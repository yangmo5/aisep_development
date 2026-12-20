import {renderDslReview} from './dsl-review.js?v=20261123english';
import {createTranslator} from '../shared/i18n.js?v=20261123english';
// ui/space/dsl-view.js — 「RDL 语义视图」浏览器渲染：图谱 / RDL 源码 / 对象检查器。
//
// 数据唯一来源：GET /api/projects/:id/requirement-space/dsl（server 的确定性投影）。
// 语义派生与文本打印复用 ./dsl-format.js，本文件只负责 DOM、交互和焦点管理。
// 安全：所有服务端文本都经 textContent / 文本节点写入，不拼接 HTML。
import {
  DSL_KIND_TONES, DSL_EDGE_LABELS,
  collectObjects, deriveEdges, compilationChain, layoutLayeredGraph, nodeCardHeight,
  printExpression, printValueType, clip, rdlSource, rdlBlock,
  summarizeView, expressionTree,
} from './dsl-format.js?v=20261123english';

const CHIPS = [
  {id: 'role', label: 'Role', kinds: ['role', 'term']},
  {id: 'entity', label: 'State', kinds: ['entity']},
  {id: 'action', label: 'Command', kinds: ['action']},
  {id: 'query', label: 'Query', kinds: ['query']},
  {id: 'constraint', label: 'Rule', kinds: ['constraint']},
  {id: 'quality', label: 'Quality', kinds: ['quality']},
  {id: 'scenario', label: 'Scenario', kinds: ['scenario']},
  {id: 'acceptance', label: 'Acceptance', kinds: ['acceptance']},
  {id: 'partial', label: 'Requirements', kinds: ['goal', 'capability', 'hole', 'decision']},
  {id: 'source', label: 'Source', kinds: ['source']},
];
const DEFAULT_CHIPS = ['role', 'entity', 'action', 'query', 'constraint', 'quality', 'scenario'];
const CHIP_BY_KIND = new Map();
for (const chip of CHIPS) for (const kind of chip.kinds) CHIP_BY_KIND.set(kind, chip.id);
const EDGE_LEGEND = ['operates', 'authorizes', 'reads', 'writes', 'constrains', 'calls', 'covers', 'cites', 'targets', 'resolves', 'typeUses'];
const MAX_SEARCH = 10;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'text') node.textContent = String(value);
    else if (key === 'class') node.className = String(value);
    else if (key === 'style') node.style.cssText = String(value);
    else if (key === 'on') for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    node.setAttribute(key, String(value));
  }
  return node;
}

function toneClass(kind) {
  const tone = DSL_KIND_TONES[kind];
  return tone ? ' is-' + tone : '';
}

function formatValue(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function shortType(type) {
  if (!type || typeof type !== 'object') return '';
  if (type.kind === 'list') return 'list';
  if (type.kind === 'record') return 'record';
  if (type.kind === 'integer') return 'integer';
  if (type.kind === 'entityRef') return 'entityRef';
  if (type.kind === 'enum') return 'enum';
  return type.kind || '';
}

export function mountDslView({root, view, onRefresh = null, getHead = null, knowledge = null, translation = createTranslator()}) {
  const t = translation;
  const tr = (cn,en) => t.locale === 'zh-CN' ? cn : en;
  const laneCopy = t.locale==='zh-CN' ? {
    partial:['需求','能力、问题与决策'], vocabulary:['术语与角色','谁可以做什么'], state:['状态','保存的数据'],
    behavior:['行为','操作和只读查询'],rules:['规则与质量','约束与指标'],acceptance:['验收与场景','可执行观察'],sources:['来源','原始资料和证据'],
  } : {};
  const chipCopy = t.locale==='zh-CN' ? {role:'角色',entity:'状态',action:'命令',query:'查询',constraint:'规则',quality:'质量',scenario:'场景',acceptance:'验收',partial:'需求',source:'来源'} : {};
  const kindLabel = kind => t.term('kind', kind) || 'Object';
  const entryLabel = entry => entry.kind === 'source' ? (entry.label || entry.id) : (t.narrative(entry.label) || entry.id);
  if (!view || view.available === false || view.schema !== 'aisep-hci-dsl-view/1') {
    const reason = view && view.reason === 'NO_SPACE' ? 'This project has no requirements workspace yet.' : 'This project has no DSL working candidate to display.';
    root.append(el('div', {class: 'dsl-empty'}, el('strong', {text: 'Unable to open the RDL view'}), el('p', {class: 'hci-muted', text: reason})));
    return {destroy() {}};
  }
  const collected = collectObjects(view);
  const objects = collected.objects;
  const state = {
    mode: 'graph',
    visible: new Set(DEFAULT_CHIPS),
    selectedId: '',
    hoveredId: '',
    focusedId: '',
    query: '',
    scale: 1,
    autoFit: true,
    layout: null,
    changeOnly: false,
  };
  const knowledgeIds = new Set(Array.isArray(knowledge?.sourceIds) ? knowledge.sourceIds : []);
  const knowledgeNames = Array.isArray(knowledge?.names) ? knowledge.names : [];
  const change = view.change && view.change.available === true ? view.change : null;
  const hasChanges = Boolean(change?.summary?.total > 0 && Array.isArray(change.units) && change.units.length);
  const unitsById = new Map();
  const parentAffected = new Set();
  for (const unit of (change && Array.isArray(change.units) ? change.units : [])) {
    if (!unit || typeof unit.id !== 'string') continue;
    unitsById.set(unit.id, unit);
    if (typeof unit.parentId === 'string') parentAffected.add(unit.parentId);
  }
  const isChangedId = id => unitsById.has(id) || parentAffected.has(id);
  let edgeCache = {key: '', edges: []};
  const allEdges = () => {
    const withSources = state.visible.has('source');
    const key = withSources ? 'sources' : 'core';
    if (edgeCache.key !== key) edgeCache = {key, edges: deriveEdges(view, {includeSources: withSources})};
    return edgeCache.edges;
  };
  const visibleKinds = () => {
    const kinds = new Set();
    for (const chip of CHIPS) if (state.visible.has(chip.id)) for (const kind of chip.kinds) kinds.add(kind);
    return kinds;
  };
  const isVisible = id => {
    const entry = objects.get(id);
    return Boolean(entry && entry.kind !== 'field' && entry.kind !== 'inputField' && visibleKinds().has(entry.kind));
  };

  const section = el('section', {class: 'dsl-view', 'data-testid': 'hci-dsl-view', 'aria-label': tr('RDL 语义视图','RDL semantic view')});
  if (knowledgeIds.size) {
    section.append(el('p', {class: 'dsl-knowledge-banner', text: 'Knowledge materials: ' + (knowledgeNames.join(', ') || 'Attached materials')
      + '; objects tagged Knowledge cite these materials.'}));
  }
  const head = el('header', {class: 'dsl-head'});
  const headText = el('div', {class: 'dsl-head-text'});
  headText.append(el('h2', {}, tr('RDL 语义视图','RDL semantic view')));
  const modes = el('div', {class: 'dsl-modes', role: 'tablist', 'aria-label': 'DSL views'});
  const modeButtons = new Map();
  for (const mode of [['graph', tr('关系图','Graph')], ['source', tr('源码','Source')]]) {
    const button = el('button', {type: 'button', role: 'tab', class: 'dsl-mode', 'data-mode': mode[0], 'data-testid': 'dsl-mode-' + mode[0], 'aria-selected': String(state.mode === mode[0]), text: mode[1]});
    button.addEventListener('click', () => setMode(mode[0]));
    modeButtons.set(mode[0], button);
    modes.append(button);
  }
  head.append(headText, modes);

  const chain = el('ol', {class: 'dsl-chain', 'aria-label': 'Compilation chain from sources to scenarios'});
  for (const step of compilationChain(view)) {
    chain.append(el('li', {class: 'dsl-chain-step', 'data-step': step.id, title: step.hint},
      el('span', {class: 'dsl-chain-label', text: step.label}),
      el('strong', {class: 'dsl-chain-value', text: String(step.value)}),
      el('span', {class: 'dsl-chain-hint', text: '· ' + step.hint})));
  }
  const compilation = el('details', {class: 'dsl-disclosure dsl-compilation', 'data-testid': 'dsl-compilation-details'},
    el('summary', {text: tr('编译与版本','Compilation and version')}), chain,
    el('p', {class: 'dsl-hash', text: `Working revision r${view.working?.revision ?? '?'} · hash ${view.working?.hash || 'Unavailable'}`}),
    view.viewHash ? el('p', {class: 'dsl-hash', text: `View hash ${view.viewHash}`}) : null,
    view.working?.spaceId ? el('p', {class: 'dsl-hash', text: `Requirements workspace ${view.working.spaceId}`}) : null);

  const searchInput = el('input', {type: 'search', class: 'dsl-search-input', 'data-testid': 'dsl-search', placeholder: tr('搜索对象、标识或类型','Search objects, IDs or types'), 'aria-label': tr('搜索 DSL 对象','Search DSL objects'), autocomplete: 'off'});
  const searchResults = el('div', {class: 'dsl-search-results', role: 'status', 'aria-live': 'polite'});
  const search = el('div', {class: 'dsl-search'}, searchInput, searchResults);
  const filters = el('div', {class: 'dsl-filters', role: 'group', 'aria-label': 'Visible object kinds'});
  const chipButtons = new Map();
  for (const chip of CHIPS) {
    const count = [...objects.values()].filter(entry => chip.kinds.includes(entry.kind) && entry.kind !== 'field' && entry.kind !== 'inputField').length;
    const button = el('button', {type: 'button', class: 'dsl-chip', 'data-testid': 'dsl-filter-' + chip.id, 'aria-pressed': String(state.visible.has(chip.id))},
      el('span', {class: 'dsl-chip-label', text: chipCopy[chip.id] ?? chip.label}), el('span', {class: 'dsl-chip-count', text: String(count)}));
    button.addEventListener('click', () => {
      if (state.visible.has(chip.id)) state.visible.delete(chip.id);
      else state.visible.add(chip.id);
      syncChips();
      renderStage();
    });
    chipButtons.set(chip.id, button);
    filters.append(button);
  }
  const filterDetails = el('details', {class: 'dsl-disclosure dsl-filter-details', 'data-testid': 'dsl-filters-details'},
    el('summary', {text: tr('筛选','Filters')}), filters);
  const zoom = el('div', {class: 'dsl-zoom'});
  const zoomOut = el('button', {type: 'button', class: 'dsl-zoom-btn', 'data-testid': 'dsl-zoom-out', title: tr('缩小','Zoom out'), text: '−'});
  const zoomIn = el('button', {type: 'button', class: 'dsl-zoom-btn', 'data-testid': 'dsl-zoom-in', title: tr('放大','Zoom in'), text: '+'});
  const fitButton = el('button', {type: 'button', class: 'dsl-zoom-btn dsl-zoom-fit', 'data-testid': 'dsl-fit', title: tr('适应宽度','Fit to width'), text: tr('适应宽度','Fit')});
  const zoomLabel = el('span', {class: 'dsl-zoom-label', text: '100%'});
  zoom.append(zoomOut, zoomLabel, zoomIn, fitButton);
  zoomOut.addEventListener('click', () => { state.autoFit = false; setScale(state.scale / 1.12); });
  zoomIn.addEventListener('click', () => { state.autoFit = false; setScale(state.scale * 1.12); });
  fitButton.addEventListener('click', () => fitScale());

  const toolbar = el('div', {class: 'dsl-toolbar'}, search, filterDetails, zoom);
  const stage = el('div', {class: 'dsl-stage', 'data-mode': state.mode});
  const inspector = el('aside', {class: 'dsl-inspector', 'data-testid': 'dsl-inspector', 'aria-label': 'DSL object inspector'});
  let renderedInspectionId = null;
  let pinnedInspection = null;
  const body = el('div', {class: 'dsl-body'}, stage, inspector);
  const banner = buildChangeBanner();
  section.append(head, compilation);
  if (banner) section.append(banner);
  section.append(toolbar, body);
  root.append(section);

  function syncChips() {
    for (const [id, button] of chipButtons) {
      button.setAttribute('aria-pressed', String(state.visible.has(id)));
      button.classList.toggle('is-off', !state.visible.has(id));
    }
  }
  function syncModeVisibility() {
    zoom.hidden = state.mode !== 'graph';
    for (const [id, button] of modeButtons) button.setAttribute('aria-selected', String(state.mode === id));
    const changeOnly = section.querySelector('[data-testid="dsl-change-only"]');
    if (changeOnly) changeOnly.hidden = state.mode === 'diff';
    const openChanges = section.querySelector('[data-testid="dsl-open-changes"]');
    if (openChanges) openChanges.setAttribute('aria-pressed', String(state.mode === 'diff'));
  }

  function syncChangeOnly() {
    const button = section.querySelector('[data-testid="dsl-change-only"]');
    if (!button) return;
    button.setAttribute('aria-pressed', String(state.changeOnly));
    button.textContent = state.changeOnly ? tr('显示全部','Show all') : tr('只看变更','Changes only');
  }

  function changeKindSummary() {
    if (!change) return '';
    return Object.entries(change.summary.kinds)
      .map(([kind, counts]) => {
        const parts = [];
        if (counts.added) parts.push('+' + counts.added);
        if (counts.modified) parts.push('~' + counts.modified);
        if (counts.removed) parts.push('-' + counts.removed);
        return kindLabel(kind) + ' ' + parts.join(' ');
      })
      .join(' · ');
  }

  function buildChangeBanner() {
    if (!hasChanges) return null;
    const total = change.summary.total;
    const banner = el('div', {class: 'dsl-change-banner' + (total ? '' : ' is-empty'), 'data-testid': 'dsl-change-banner'});
    const copy = el('div', {class: 'dsl-change-copy'});
    copy.append(el('strong', {text: total ? tr('语义变更','Semantic changes') : tr('工作版已更新','Working version updated')}));
    copy.append(el('span', {class: 'dsl-change-range', text: 'r' + (change.from.revision ?? '?') + ' → r' + (change.to.revision ?? '?') + (total ? ' · Added ' + change.summary.added + ' · Modified ' + change.summary.modified + ' · Removed ' + change.summary.removed : ' · No semantic differences from the previous working version')}));
    if (total) copy.append(el('span', {class: 'dsl-change-kinds', text: changeKindSummary()}));
    banner.append(copy);
    if (total) {
      const actions = el('div', {class: 'dsl-change-actions'});
      const only = el('button', {type: 'button', class: 'dsl-change-btn', 'data-testid': 'dsl-change-only', 'aria-pressed': String(state.changeOnly), text: state.changeOnly ? tr('显示全部','Show all') : tr('只看变更','Changes only')});
      only.addEventListener('click', () => {
        state.changeOnly = !state.changeOnly;
        // 只看变化时自动打开变化对象所在类别，否则隐藏层会被整体压暗而看不到差异。
        if (state.changeOnly) {
          for (const unit of change.units) {
            const chip = CHIP_BY_KIND.get(unit.kind);
            if (chip) state.visible.add(chip);
          }
          syncChips();
        }
        only.textContent = state.changeOnly ? tr('显示全部','Show all') : tr('只看变更','Changes only');
        only.setAttribute('aria-pressed', String(state.changeOnly));
        renderStage();
      });
      const open = el('button', {type: 'button', class: 'dsl-change-btn', 'data-testid': 'dsl-open-changes', 'aria-pressed': 'false', text: tr('变更','Changes')});
      open.addEventListener('click', () => setMode('diff'));
      actions.append(only, open);
      banner.append(actions);
    }
    return banner;
  }
  function setMode(mode) {
    if (!['graph', 'source'].includes(mode) && !(mode === 'diff' && hasChanges)) return;
    if (state.mode === mode) return;
    state.mode = mode;
    stage.dataset.mode = mode;
    for (const [id, button] of modeButtons) button.setAttribute('aria-selected', String(id === mode));
    zoom.hidden = mode !== 'graph';
    renderStage();
  }

  function setScale(value) {
    state.scale = Math.min(1.6, Math.max(0.4, value));
    applyScale();
  }
  function applyScale() {
    const world = stage.querySelector('.dsl-world');
    const wrap = stage.querySelector('.dsl-world-wrap');
    if (!world || !wrap || !state.layout) return;
    world.style.transform = 'scale(' + state.scale + ')';
    wrap.style.width = Math.round(state.layout.width * state.scale) + 'px';
    wrap.style.height = Math.round(state.layout.height * state.scale) + 'px';
    zoomLabel.textContent = Math.round(state.scale * 100) + '%';
  }
  function fitScale() {
    const canvas = stage.querySelector('.dsl-canvas');
    if (!canvas || !state.layout) return;
    const width = Math.max(320, canvas.clientWidth - 4);
    state.autoFit = true;
    state.scale = Math.min(1.1, Math.max(0.45, width / state.layout.width));
    applyScale();
  }

  function renderStage() {
    state.hoveredId = '';
    state.focusedId = '';
    if (state.mode === 'source') renderSourceStage();
    else if (state.mode === 'diff') renderChangeStage();
    else renderGraphStage();
    syncModeVisibility();
    syncInspection();
  }

  const asArray = value => (Array.isArray(value) ? value : []);

  /* ---------------- 图谱 ---------------- */

  function edgeStats(id, edges) {
    const stats = {};
    for (const edge of edges) if (edge.from === id) stats[edge.kind] = (stats[edge.kind] || 0) + 1;
    return stats;
  }

  function cardSubLines(entry, edges) {
    const object = entry.object || {};
    const lines = [];
    if (entry.kind === 'entity') {
      const fields = asArray(object.fields);
      for (const field of fields.slice(0, 5)) {
        lines.push({cls: 'dsl-card-field', text: (field.name ? t.narrative(field.name) + ' · ' : '') + t.term('type', shortType(field.valueType))});
      }
      if (fields.length > 5) lines.push({cls: 'dsl-card-more', text: '+' + (fields.length - 5) + ' fields'});
    } else if (entry.kind === 'action') {
      const stats = edgeStats(entry.id, edges);
      lines.push({cls: 'dsl-card-meta', text: tr('输入 ','Inputs ') + asArray(object.inputFields).length + tr(' · 写入 ',' · Writes ') + (stats.writes || 0) + tr(' · 读取 ',' · Reads ') + (stats.reads || 0)});
    } else if (entry.kind === 'query') {
      lines.push({cls: 'dsl-card-meta', text: tr('角色 ','Roles ') + asArray(object.allowedRoles).length + tr(' · 结果 ',' · Result ') + printValueType(object.resultType)});
    } else if (entry.kind === 'scenario') {
      const stepCount = asArray(object.steps).length;
      lines.push({cls: 'dsl-card-meta', text: stepCount + (stepCount === 1 ? tr(' 步 · ',' step · ') : tr(' 步 · ',' steps · ')) + (entry.object.description ? clip(t.narrative(entry.object.description), 24) : tr('可执行观察','Executable observations'))});
    } else if (entry.kind === 'constraint') {
      lines.push({cls: 'dsl-card-meta', text: 'Entity ' + (t.narrative(objects.get(object.entityId)?.label) || object.entityId || '—')});
    } else if (entry.kind === 'quality') {
      const target = object.target ? object.target.metric + ' ' + object.target.operator + ' ' + object.target.value + (object.target.unit || '') : '—';
      lines.push({cls: 'dsl-card-meta', text: target});
    } else if (entry.kind === 'acceptance') {
      lines.push({cls: 'dsl-card-meta', text: clip(t.narrative(object.text), 34)});
    } else if (entry.kind === 'goal') {
      lines.push({cls: 'dsl-card-meta', text: clip(t.narrative(object.text), 38)});
    } else if (entry.kind === 'hole') {
      lines.push({cls: 'dsl-card-meta', text: (t.term('review', object.status) || '') + ' · ' + asArray(object.alternatives).length + ' alternatives'});
    } else if (entry.kind === 'decision') {
      lines.push({cls: 'dsl-card-meta', text: clip(object.note, 30) || 'Recorded'});
    } else if (entry.kind === 'capability') {
      lines.push({cls: 'dsl-card-meta', text: (object.kind || '') + ' → ' + (objects.get(object.targetId)?.label || object.targetId || '')});
    } else if (entry.kind === 'role') {
      const authorized = edges.filter(edge => edge.to === entry.id && edge.kind === 'authorizes').length;
      lines.push({cls: 'dsl-card-meta', text: authorized ? tr('已授权 ','Authorizes ') + authorized + (authorized === 1 ? tr(' 项操作或查询',' command/query') : tr(' 项操作或查询',' commands/queries')) : tr('暂无已授权操作','No authorized operations')});
    } else if (entry.kind === 'source') {
      lines.push({cls: 'dsl-card-meta', text: clip(object.text, 36)});
    }
    return lines;
  }

  function renderGraphStage() {
    const kinds = visibleKinds();
    const nodes = [...objects.values()]
      .filter(entry => entry.kind !== 'field' && entry.kind !== 'inputField' && kinds.has(entry.kind))
      .map(entry => Object.assign({}, entry, {height: nodeCardHeight(entry)}));
    const nodeIds = new Set(nodes.map(node => node.id));
    const edges = allEdges().filter(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to));
    stage.dataset.count = String(nodes.length);
    if (!nodes.length) {
      stage.replaceChildren(el('div', {class: 'dsl-empty'},
        el('strong', {text: 'No objects match the current filters'}),
        el('p', {class: 'hci-muted', text: 'Enable an object kind above to display it in the graph.'}),
        el('button', {type: 'button', class: 'btn small', text: 'Show default kinds', on: {click: () => { state.visible = new Set(DEFAULT_CHIPS); syncChips(); renderStage(); }}}),
      ));
      state.layout = null;
      return;
    }
    const layout = layoutLayeredGraph(nodes, {cardWidth: 168, laneGap: 58, rowGap: 12, padding: 22, laneTitle: 34});
    state.layout = layout;
    const world = el('div', {class: 'dsl-world', style: 'width:' + layout.width + 'px;height:' + layout.height + 'px'});
    const svg = svgEl('svg', {class: 'dsl-edges', width: layout.width, height: layout.height, viewBox: '0 0 ' + layout.width + ' ' + layout.height, 'aria-hidden': 'true'});
    const defs = svgEl('defs', {});
    for (const kind of EDGE_LEGEND) {
      const marker = svgEl('marker', {id: 'dsl-arrow-' + kind, viewBox: '0 0 8 8', refX: 7.5, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse'});
      const path = svgEl('path', {d: 'M0 0 L8 4 L0 8 Z'});
      path.style.fill = 'var(--dsl-edge-' + kind + ')';
      marker.append(path);
      defs.append(marker);
    }
    svg.append(defs);
    const pairSeen = new Map();
    for (const edge of edges) {
      const pair = edge.from + '|' + edge.to;
      const index = pairSeen.get(pair) || 0;
      pairSeen.set(pair, index + 1);
      const offset = index === 0 ? 0 : (index % 2 ? 1 : -1) * Math.ceil(index / 2) * 7;
      const route = routeEdgeFor(edge, layout.positions, offset);
      if (!route) continue;
      const path = svgEl('path', {d: route.d, class: 'dsl-edge is-' + edge.kind, 'data-from': edge.from, 'data-to': edge.to, 'data-kind': edge.kind, 'marker-end': 'url(#dsl-arrow-' + edge.kind + ')'});
      if (state.changeOnly && !isChangedId(edge.from) && !isChangedId(edge.to)) path.classList.add('is-filtered');
      const title = svgEl('title', {});
      const fromLabel = objects.get(edge.from)?.label || edge.from;
      const toLabel = objects.get(edge.to)?.label || edge.to;
      title.textContent = fromLabel + ' → ' + toLabel + ' (' + (DSL_EDGE_LABELS[edge.kind] || edge.kind) + ', ' + edge.count + (edge.count === 1 ? ' evidence entry)' : ' evidence entries)');
      path.append(title);
      svg.append(path);
    }
    world.append(svg);
    for (const lane of layout.lanes) {
      world.append(el('div', {class: 'dsl-lane-head', style: 'left:' + lane.x + 'px;width:' + lane.width + 'px;top:6px'},
        el('strong', {text: laneCopy[lane.id]?.[0] ?? lane.label}), el('span', {text: lane.count + ' · ' + (laneCopy[lane.id]?.[1] ?? lane.hint)})));
    }
    for (const node of nodes) {
      const position = layout.positions.get(node.id);
      if (!position) continue;
      const ownUnit = unitsById.get(node.id);
      const affected = !ownUnit && parentAffected.has(node.id);
      const changeClass = ownUnit ? ' is-change-' + ownUnit.status : affected ? ' is-change-affected' : '';
      const filterClass = state.changeOnly && !ownUnit && !affected ? ' is-filtered' : '';
      const card = el('button', {type: 'button', class: 'dsl-card' + (node.id === state.selectedId ? ' is-selected' : '') + changeClass + filterClass,
        style: 'left:' + position.x + 'px;top:' + position.y + 'px;width:' + position.w + 'px;height:' + position.h + 'px',
        'data-object-id': node.id, 'data-testid': 'dsl-card-' + node.id, 'aria-pressed': String(node.id === state.selectedId)});
      if (ownUnit || affected) card.append(el('span', {class: 'dsl-card-change is-' + (ownUnit ? ownUnit.status : 'affected'), text: ownUnit ? CHANGE_STATUS_LABELS[ownUnit.status] : 'Child changes'}));
      card.append(el('span', {class: 'dsl-card-kind' + toneClass(node.kind), text: kindLabel(node.kind)}));
      if (Array.isArray(node.object?.sourceRefs) && node.object.sourceRefs.some(id => knowledgeIds.has(id))) {
        card.append(el('span', {class: 'dsl-card-knowledge', text: 'Knowledge'}));
      }
      card.append(el('strong', {class: 'dsl-card-title', text: entryLabel(node)}));
      card.append(el('span', {class: 'dsl-card-id', text: node.id}));
      for (const line of cardSubLines(node, edges)) card.append(el('span', {class: line.cls, text: line.text}));
      card.addEventListener('click', () => select(node.id, {focus: false}));
      card.addEventListener('pointerenter', () => preview('hoveredId', node.id));
      card.addEventListener('pointerleave', () => preview('hoveredId', ''));
      card.addEventListener('focus', () => preview('focusedId', node.id));
      card.addEventListener('blur', () => preview('focusedId', ''));
      world.append(card);
    }
    const wrap = el('div', {class: 'dsl-world-wrap'}, world);
    const canvas = el('div', {class: 'dsl-canvas', tabindex: '0'}, wrap);
    canvas.addEventListener('click', event => {
      if (!event.target.closest('.dsl-card')) select('');
    });
    stage.replaceChildren(canvas,
      el('p', {class: 'dsl-hint'}, tr('悬停预览关系，点击选中节点。点击画布或按 Esc 取消选择。','Hover to preview relationships. Click to keep a node selected; click the canvas or press Escape to clear.')));
    applyScale();
    requestAnimationFrame(() => { if (state.autoFit && stage.isConnected) fitScale(); });
  }

  function routeEdgeFor(edge, positions, offset) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) return null;
    const rightward = to.x > from.x;
    const leftward = to.x < from.x;
    if (!rightward && !leftward) {
      const sx = from.x + from.w;
      const sy = from.y + from.h - 12;
      const ex = to.x + to.w;
      const ey = to.y + 12;
      const bulge = Math.max(from.w, to.w) * 0.5 + 30 + Math.abs(offset);
      return {d: 'M ' + sx + ' ' + sy + ' C ' + (sx + bulge) + ' ' + (sy + offset) + ', ' + (ex + bulge) + ' ' + (ey + offset) + ', ' + (ex + 3) + ' ' + ey};
    }
    const sx = rightward ? from.x + from.w : from.x;
    const sy = from.y + from.h / 2 + offset;
    const ex = rightward ? to.x : to.x + to.w;
    const ey = to.y + to.h / 2 - offset;
    const bend = (sx + ex) / 2;
    return {d: 'M ' + sx + ' ' + sy + ' C ' + bend + ' ' + sy + ', ' + bend + ' ' + ey + ', ' + (ex + (rightward ? -3 : 3)) + ' ' + ey};
  }

  function highlight(id) {
    const entry = objects.get(id);
    if (entry?.parentId) id = entry.parentId;
    if (!isVisible(id)) id = '';
    const paths = stage.querySelectorAll('.dsl-edge');
    const related = new Set(id ? [id] : []);
    for (const path of paths) {
      const connected = !id || path.dataset.from === id || path.dataset.to === id;
      path.classList.toggle('is-hot', Boolean(id) && connected);
      path.classList.toggle('is-dim', Boolean(id) && !connected);
      if (id && connected) { related.add(path.dataset.from); related.add(path.dataset.to); }
    }
    const cards = stage.querySelectorAll('.dsl-card');
    for (const card of cards) {
      const connected = !id || related.has(card.dataset.objectId);
      card.classList.toggle('is-active', Boolean(id) && card.dataset.objectId === id);
      card.classList.toggle('is-related', Boolean(id) && connected && card.dataset.objectId !== id);
      card.classList.toggle('is-dim', Boolean(id) && !connected);
    }
  }

  function inspectedId() {
    return state.mode === 'graph' ? state.hoveredId || state.focusedId || state.selectedId : state.selectedId;
  }

  function syncInspection() {
    highlight(inspectedId());
    renderInspector();
  }

  function preview(key, id) {
    if (state[key] === id) return;
    const previousId = inspectedId();
    state[key] = id;
    if (previousId !== inspectedId()) syncInspection();
  }

  /* ---------------- RDL 源码 ---------------- */

  function renderSourceStage() {
    const source = rdlSource(view);
    const container = el('div', {class: 'dsl-source', 'data-testid': 'dsl-source'});
    for (const sectionMeta of source.sections) {
      const sec = el('section', {class: 'dsl-sec', 'data-section': sectionMeta.id});
      sec.append(el('h3', {}, sectionMeta.label, el('span', {class: 'dsl-count', text: String(sectionMeta.blocks.length)})));
      for (const block of sectionMeta.blocks) {
        const ownUnit = block.objectId ? unitsById.get(block.objectId) : null;
        const affected = Boolean(block.objectId) && !ownUnit && parentAffected.has(block.objectId);
        const changeClass = ownUnit ? ' is-change-' + ownUnit.status : affected ? ' is-change-affected' : '';
        const filterClass = state.changeOnly && block.objectId && !ownUnit && !affected ? ' is-filtered' : '';
        const blockNode = el('div', {class: 'dsl-block' + (block.objectId ? ' is-clickable' : '') + (block.objectId && block.objectId === state.selectedId ? ' is-selected' : '') + changeClass + filterClass,
          'data-object-id': block.objectId || null, 'data-kind': block.kind,
          tabindex: block.objectId ? '0' : null, role: block.objectId ? 'button' : null,
          'data-testid': block.objectId ? 'dsl-source-block-' + block.objectId : null});
        if (ownUnit || affected) blockNode.append(el('span', {class: 'dsl-source-change is-' + (ownUnit ? ownUnit.status : 'affected'), text: ownUnit ? CHANGE_STATUS_LABELS[ownUnit.status] : 'Child changes'}));
        for (const line of block.lines) {
          const lineNode = el('div', {class: 'dsl-line', style: 'padding-left:' + (line.indent * 20) + 'px'});
          for (const t of line.tokens) lineNode.append(el('span', {class: 'dsl-tk-' + t.cls, text: t.text}));
          blockNode.append(lineNode);
        }
        if (block.objectId) {
          blockNode.addEventListener('click', () => select(block.objectId, {focus: false}));
          blockNode.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(block.objectId, {focus: false}); }
          });
        }
        sec.append(blockNode);
      }
      container.append(sec);
    }
    stage.replaceChildren(container,
      el('p', {class: 'dsl-hint'}, 'This is a readable projection of the same typed semantics. IDs stay stable and expressions retain their AST structure. Select a block to inspect its sources and relationships.'));
  }

  /* ---------------- 语义变化 ---------------- */

  const CHANGE_STATUS_LABELS = {added: 'Added', modified: 'Modified', removed: 'Removed', affected: 'Child changes'};
  const PATH_LABELS = {
    '/guard': 'Preconditions', '/effects': 'Effects', '/notices': 'Result messages', '/allowedRoles': 'Authorized roles',
    '/inputFields': 'Input fields', '/fields': 'Field', '/visibility': 'Visibility', '/predicate': 'Predicate',
    '/projection': 'Projection', '/orderBy': 'Order', '/window': 'Pagination', '/resultType': 'Result type',
    '/condition': 'Condition', '/target': 'Quality target', '/verification': 'Verification method', '/validationStage': 'Verification stage',
    '/text': 'Text', '/name': 'Name', '/title': 'Title', '/sourceRefs': 'Source evidence', '/valueType': 'Type',
    '/nullable': 'Nullable', '/nonEmpty': 'Non-empty text', '/entityId': 'Entity', '/source': 'Source field',
    '/initial': 'Initial state', '/steps': tr('步骤','Steps'), '/expect': 'Expected result', '/input': 'Input', '/value': 'Value',
    '/status': 'State', '/resolution': 'Resolution', '/alternatives': 'Alternatives', '/basis': 'Basis',
    '/targetId': 'Target object', '/kind': 'Type', '/scope': 'Scope', '/presentation': 'Presentation',
    '/queries': 'Query', '/holes': 'Open question', '/decisions': 'Decision', '/capabilities': 'Capability',
  };
  const EVENT_LABELS = {
    space_decision: 'Business decision recorded', space_source_reviewed: 'Source review updated', space_prototype_trial: 'Prototype trial',
    space_feedback_applied: 'Feedback applied', space_knowledge_adopted: 'Knowledge adopted', space_knowledge_reprojected: 'Knowledge reprojected',
    space_policy_guard_repaired: 'Rule repair recorded', space_baseline_accepted: 'Baseline accepted',
    space_interpretation_updated: 'Interpretation updated', space_selection: 'Selection recorded', space_probe: 'Clarification',
    space_delivery_exported: 'Delivery exported', 'space-created': 'Requirements workspace created',
  };

  function pathLabel(path) {
    if (!path || path === '/') return 'Entire object';
    const parts = path.split('/').filter(Boolean);
    const first = PATH_LABELS['/' + parts[0]] || parts[0];
    const rest = parts.slice(1).map(part => (/^\d+$/.test(part) ? 'Item ' + (Number(part) + 1) + ' items' : (PATH_LABELS['/' + part] || part)));
    return [first].concat(rest).join(' · ');
  }

  function pathChips(paths) {
    const wrap = el('div', {class: 'dsl-change-paths'});
    for (const path of paths || []) wrap.append(el('span', {class: 'dsl-change-path', title: path, text: pathLabel(path)}));
    return wrap;
  }

  function rdlBlockNode(block, extraClass = '') {
    const wrap = el('div', {class: 'dsl-diff-code' + (extraClass ? ' ' + extraClass : '')});
    for (const line of block.lines) {
      const lineNode = el('div', {class: 'dsl-line', style: 'padding-left:' + (line.indent * 18) + 'px'});
      for (const t of line.tokens) lineNode.append(el('span', {class: 'dsl-tk-' + t.cls, text: t.text}));
      wrap.append(lineNode);
    }
    return wrap;
  }

  function unitBlock(unit, which) {
    const object = which === 'before' ? unit.before : unit.after;
    if (!object) return null;
    try {
      return rdlBlockNode(rdlBlock({kind: unit.kind, object, id: unit.id, label: unit.label}));
    } catch {
      return el('pre', {class: 'dsl-diff-code', text: JSON.stringify(object, null, 2)});
    }
  }

  function changeSection(unit) {
    const wrap = el('section', {class: 'dsl-insp-section dsl-insp-change is-' + unit.status, 'data-testid': 'dsl-insp-change'});
    wrap.append(el('h3', {}, tr('变更','Changes'), el('span', {class: 'dsl-change-status is-' + unit.status, text: CHANGE_STATUS_LABELS[unit.status] || unit.status})));
    if (unit.status === 'modified' && unit.paths && unit.paths.length) wrap.append(pathChips(unit.paths));
    if (unit.before) {
      wrap.append(el('h4', {class: 'dsl-diff-label', text: 'Before'}));
      const before = unitBlock(unit, 'before');
      if (before) wrap.append(before);
    }
    if (unit.after) {
      wrap.append(el('h4', {class: 'dsl-diff-label', text: unit.status === 'added' ? 'Added object' : 'After'}));
      const after = unitBlock(unit, 'after');
      if (after) wrap.append(after);
    }
    if (unit.status === 'removed') wrap.append(el('p', {class: 'hci-muted', text: 'This object was removed from the current working version. Only its previous content remains.'}));
    return wrap;
  }

  function childChangeSection(units) {
    const wrap = el('section', {class: 'dsl-insp-section dsl-insp-change', 'data-testid': 'dsl-insp-child-changes'});
    wrap.append(el('h3', {}, 'Child changes', el('span', {class: 'dsl-change-status', text: String(units.length)})));
    const list = el('ul', {class: 'dsl-child-changes'});
    for (const unit of units) {
      const item = el('li');
      const button = el('button', {type: 'button', class: 'dsl-child-change is-' + unit.status});
      button.append(el('span', {class: 'dsl-change-status is-' + unit.status, text: CHANGE_STATUS_LABELS[unit.status] || unit.status}));
      button.append(el('span', {text: unit.label || unit.id}));
      button.append(el('span', {class: 'dsl-child-change-kind', text: kindLabel(unit.kind)}));
      button.addEventListener('click', () => select(unit.id, {focus: false}));
      item.append(button);
      list.append(item);
    }
    wrap.append(list);
    return wrap;
  }

  function findCardNode(id) {
    for (const card of stage.querySelectorAll('.dsl-card')) if (card.dataset.objectId === id) return card;
    return null;
  }

  function locateUnit(unit) {
    state.changeOnly = true;
    syncChangeOnly();
    setMode('graph');
    select(unit.id, {focus: false});
    const target = unit.kind === 'field' || unit.kind === 'inputField' ? unit.parentId : unit.id;
    requestAnimationFrame(() => {
      const card = findCardNode(target) || findCardNode(unit.id);
      if (card && card.scrollIntoView) card.scrollIntoView({block: 'center', inline: 'center'});
    });
  }

  function eventLabel(kind) {
    return EVENT_LABELS[kind] || kind || 'Workspace updated';
  }

  function renderChangeStage() {
    stage.dataset.count = String(change ? change.units.length : 0);
    const wrap = el('div', {class: 'dsl-diff', 'data-testid': 'dsl-change-list'});
    if (!change) {
      wrap.append(el('div', {class: 'dsl-empty'},
        el('strong', {text: 'This is the first working version'}),
        el('p', {class: 'hci-muted', text: 'Changes will appear here by object after the next requirements revision.'})));
      stage.replaceChildren(wrap);
      return;
    }
    const head = el('header', {class: 'dsl-diff-head'});
    head.append(el('h3', {}, tr('语义变更','Semantic changes'), el('span', {class: 'dsl-change-status', text: String(change.summary.total)})));
    head.append(el('p', {class: 'dsl-diff-range', text: 'Working revision r' + (change.from.revision ?? '?') + ' → r' + (change.to.revision ?? '?') + ' · Added ' + change.summary.added + ' · Modified ' + change.summary.modified + ' · Removed ' + change.summary.removed}));
    const kinds = el('div', {class: 'dsl-diff-kinds'});
    for (const [kind, counts] of Object.entries(change.summary.kinds)) {
      const parts = [];
      if (counts.added) parts.push('+' + counts.added);
      if (counts.modified) parts.push('~' + counts.modified);
      if (counts.removed) parts.push('-' + counts.removed);
      kinds.append(el('span', {class: 'dsl-diff-kind-chip'}, kindLabel(kind) + ' ' + parts.join(' ')));
    }
    head.append(kinds);
    wrap.append(head);
    if (change.events && change.events.length) {
      const events = el('details', {class: 'dsl-diff-events'}, el('summary', {text: 'Records that triggered these changes (' + change.events.length + '）'}));
      const list = el('ul');
      for (const event of change.events) {
        const when = typeof event.recordedAt === 'string' ? event.recordedAt.slice(5, 16).replace('T', ' ') : '';
        const row = el('li');
        row.append(el('strong', {text: eventLabel(event.kind)}));
        if (when) row.append(el('span', {class: 'dsl-diff-event-time', text: when}));
        if (event.note) row.append(el('span', {class: 'dsl-diff-event-note', text: event.note}));
        list.append(row);
      }
      events.append(list);
      wrap.append(events);
    }
    if (!change.units.length) {
      wrap.append(el('p', {class: 'dsl-diff-empty', text: 'The current and previous working versions have no typed semantic differences.'}));
      stage.replaceChildren(wrap, el('p', {class: 'dsl-hint'}, 'This list shows DSL semantic differences. Audit events remain in the requirements workspace.'));
      return;
    }
    const review = el('div', {class: 'dsl-shared-review'});
    let reviewState = {mode: 'business'};
    const paint = () => renderDslReview(review, {change, title: 'Working version differences', state: reviewState,
      onState: next => { reviewState = next; paint(); }, onLocate: unit => locateUnit(unit)});
    paint();
    wrap.append(review);
    stage.replaceChildren(wrap);
  }

  /* ---------------- 检查器 ---------------- */

  function select(id, {focus = false, reveal = true} = {}) {
    if (state.selectedId !== (id || '')) pinnedInspection = null;
    state.selectedId = id || '';
    state.hoveredId = '';
    state.focusedId = '';
    const entry = id ? objects.get(id) : null;
    if (reveal && entry) {
      const chip = CHIP_BY_KIND.get(entry.kind);
      if (chip && !state.visible.has(chip)) {
        state.visible.add(chip);
        syncChips();
        renderStage();
      }
    }
    for (const card of stage.querySelectorAll('.dsl-card')) {
      const active = card.dataset.objectId === state.selectedId;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', String(active));
    }
    for (const block of stage.querySelectorAll('.dsl-block')) block.classList.toggle('is-selected', block.dataset.objectId === state.selectedId);
    syncInspection();
    if (focus) {
      const heading = inspector.querySelector('h2');
      if (heading) heading.focus();
    }
  }

  function linkButton(id, fallbackLabel) {
    const entry = objects.get(id);
    const button = el('button', {type: 'button', class: 'dsl-link', 'data-link-id': id});
    button.append(el('span', {class: 'dsl-link-label', text: entry ? entryLabel(entry) : (fallbackLabel || id)}));
    const kind = entry ? entry.kind : 'unknown';
    if (!['field', 'inputField'].includes(kind)) button.append(el('span', {class: 'dsl-link-kind', text: entry ? kindLabel(kind) : 'Unresolved'}));
    button.addEventListener('click', () => select(id, {focus: false, reveal: true}));
    return button;
  }

  function facts(rows) {
    const dl = el('dl', {class: 'dsl-facts'});
    for (const [label, value] of rows) {
      if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) continue;
      dl.append(el('dt', {text: label}));
      const dd = el('dd');
      if (value instanceof Node) dd.append(value);
      else if (Array.isArray(value)) {
        for (const item of value) {
          if (item instanceof Node) dd.append(item);
          else dd.append(el('span', {class: 'dsl-tag', text: String(item)}));
        }
      } else dd.textContent = String(value);
      dl.append(dd);
    }
    return dl;
  }

  function expressionView(expr) {
    const tree = expressionTree(expr);
    return treeNode(tree);
  }

  function treeNode(node) {
    const wrap = el('div', {class: 'dsl-expr', 'data-op': node.op});
    const row = el('div', {class: 'dsl-expr-row'});
    row.append(el('span', {class: 'dsl-expr-op', text: node.label}));
    if (node.value !== null && node.value !== undefined && node.value !== '') row.append(el('span', {class: 'dsl-expr-value', text: String(node.value)}));
    for (const ref of node.refs || []) if (objects.has(ref.id)) row.append(linkButton(ref.id, ref.id));
    wrap.append(row);
    if (node.children && node.children.length) {
      const list = el('ul', {class: 'dsl-expr-children'});
      for (const child of node.children) {
        const item = el('li');
        if (child.key) item.append(el('span', {class: 'dsl-expr-key', text: child.key + ': '}));
        item.append(treeNode(child));
        list.append(item);
      }
      wrap.append(list);
    }
    return wrap;
  }

  function expressionBlock(label, expr, open = false) {
    if (expr === null || expr === undefined) return null;
    const details = el('details', {class: 'dsl-expr-block'}, el('summary', {text: label}));
    if (open) details.open = true;
    details.append(expressionView(expr));
    return details;
  }

  function effectLine(effect) {
    return el('div', {class: 'dsl-effect'},
      el('code', {class: 'dsl-effect-field', text: effect.fieldId}),
      el('span', {class: 'dsl-effect-op', text: ' := '}),
      el('code', {class: 'dsl-effect-value', text: printExpression(effect.value)}),
    );
  }

  function fieldDetail(entry) {
    const field = entry.object || {};
    const parent = entry.parentId ? objects.get(entry.parentId) : null;
    const readers = [];
    const writers = [];
    const model = view.model || {};
    for (const action of asArray(model.actions)) {
      if (asArray(action.effects).some(effect => effect.fieldId === entry.id)) writers.push(action.id);
      const refs = [];
      gatherExpressionFields(action.guard, refs);
      for (const effect of asArray(action.effects)) gatherExpressionFields(effect.value, refs);
      for (const notice of asArray(action.notices)) gatherExpressionFields(notice.condition, refs);
      if (refs.includes(entry.id) && !readers.includes(action.id)) readers.push(action.id);
    }
    for (const query of asArray(model.queries)) {
      const refs = [];
      for (const key of ['source', 'visibility', 'predicate', 'projection', 'orderBy']) gatherExpressionFields(query[key], refs);
      if (refs.includes(entry.id) && !readers.includes(query.id)) readers.push(query.id);
    }
    return [
      facts([
        ['Type', printValueType(field.valueType)],
        ['Parent', parent ? linkButton(parent.id) : null],
        ['Nullable', field.nullable ? 'Yes' : 'No'],
        ['Non-empty text', field.nonEmpty ? 'Yes' : 'No'],
        ['Writers', writers.map(id => linkButton(id))],
        ['Readers', readers.map(id => linkButton(id))],
      ]),
    ];
  }

  function gatherExpressionFields(expr, acc) {
    if (!expr || typeof expr !== 'object' || typeof expr.op !== 'string') return;
    if (expr.op === 'field' && typeof expr.id === 'string' && !acc.includes(expr.id)) acc.push(expr.id);
    if (expr.op === 'literal') return;
    for (const [key, value] of Object.entries(expr)) {
      if (key === 'op') continue;
      if (Array.isArray(value)) value.forEach(item => gatherExpressionFields(item, acc));
      else if (value && typeof value === 'object') gatherExpressionFields(value, acc);
    }
  }

  function objectDetails(entry) {
    const object = entry.object || {};
    switch (entry.kind) {
      case 'role': return [facts([['Name', object.name], ['Object ID', entry.id]])];
      case 'term': return [facts([['Members', asArray(object.members)]])];
      case 'goal': return [el('p', {class: 'dsl-text', text: t.narrative(object.text)})];
      case 'entity': {
        const rows = collected.fieldsByEntity.get(entry.id) || [];
        const wrap = el('div', {class: 'dsl-fields'});
        for (const row of rows) {
          const button = el('button', {type: 'button', class: 'dsl-field-row', 'data-testid': 'dsl-field-' + row.id});
          button.append(el('span', {class: 'dsl-field-name', text: t.narrative(row.object.name) || row.id}));
          button.append(el('span', {class: 'dsl-field-type', text: printValueType(row.object.valueType)}));
          button.addEventListener('click', () => select(row.id, {focus: false}));
          wrap.append(button);
        }
        return [rows.length ? wrap : el('p', {class: 'hci-muted', text: 'This entity has no fields.'})];
      }
      case 'action': {
        const nodes = [
          facts([
            ['Operates on', object.entityId ? linkButton(object.entityId) : null],
            ['Authorized roles', asArray(object.allowedRoles).map(id => linkButton(id))],
            ['Input fields', asArray(object.inputFields).map(field => field.name ? field.name + '（' + printValueType(field.valueType) + '）' : field.id)],
          ]),
        ];
        const guard = expressionBlock('Guard (evaluated against the same prior state)', object.guard, true);
        if (guard) nodes.push(guard);
        for (const effect of asArray(object.effects)) nodes.push(effectLine(effect));
        for (const notice of asArray(object.notices)) {
          const noticeNode = el('div', {class: 'dsl-notice'});
          noticeNode.append(el('span', {class: 'dsl-notice-status is-' + (notice.status === 'denied' ? 'bad' : 'ok'), text: notice.status}));
          if (notice.condition) {
            const cond = expressionBlock('Condition', notice.condition);
            if (cond) noticeNode.append(cond);
          }
          if (notice.message) noticeNode.append(el('p', {class: 'dsl-notice-text', text: printExpression(notice.message)}));
          nodes.push(noticeNode);
        }
        return nodes;
      }
      case 'query': {
        const nodes = [
          facts([
            ['Authorized roles', asArray(object.allowedRoles).map(id => linkButton(id))],
            ['Row variable', object.rowVariable],
            ['Result type', printValueType(object.resultType)],
          ]),
        ];
        for (const key of [['source', 'Source field from'], ['visibility', 'Visibility visible'], ['predicate', 'Predicate where'], ['projection', 'Projection project'], ['orderBy', 'Stable order orderBy'], ['window', 'Pagination window']]) {
          const block = expressionBlock(key[1], object[key[0]]);
          if (block) nodes.push(block);
        }
        return nodes;
      }
      case 'constraint': {
        const nodes = [facts([['Target entity', object.entityId ? linkButton(object.entityId) : null], ['Rule description', t.narrative(object.text)]])];
        const condition = expressionBlock('Invariant (holds in every valid state)', object.condition, true);
        if (condition) nodes.push(condition);
        return nodes;
      }
      case 'quality': {
        const target = object.target ? object.target.metric + ' ' + object.target.operator + ' ' + object.target.value + (object.target.unit ? ' ' + object.target.unit : '') : null;
        return [facts([
          ['Metric target', target],
          ['Measurement conditions', t.narrative(object.condition)],
          ['Verification method', object.verification ? object.verification.method : null],
          ['Measurement procedure', object.verification ? t.narrative(object.verification.procedure) : null],
          ['Verification stage', object.validationStage],
        ])];
      }
      case 'acceptance': {
        return [el('p', {class: 'dsl-text', text: t.narrative(object.text)}),
          facts([['Related scenarios', asArray(object.scenarioIds).map(id => linkButton(id))]])];
      }
      case 'scenario': {
        const initial = object.initial && typeof object.initial === 'object' ? Object.entries(object.initial) : [];
        const nodes = [];
        if (object.description) nodes.push(el('p', {class: 'hci-muted', text: t.narrative(object.description)}));
        if (initial.length) {
          const list = el('ul', {class: 'dsl-initial'});
          for (const [key, value] of initial) list.append(el('li', {}, el('code', {text: key}), el('span', {text: ' = '}), el('code', {text: formatValue(value)})));
          nodes.push(el('h3', {class: 'dsl-subhead', text: 'Initial state'}), list);
        }
        const steps = el('ol', {class: 'dsl-steps'});
        for (const step of asArray(object.steps)) {
          const item = el('li', {class: 'dsl-step'});
          item.append(el('strong', {text: t.narrative(step.label) || step.id || tr('步骤','Steps')}));
          const target = step.kind === 'query' ? step.queryId : step.actionId;
          if (target) item.append(el('span', {class: 'dsl-step-target'}, step.kind === 'query' ? 'Query ' : 'Command ', linkButton(target)));
          if (step.input && Object.keys(step.input).length) item.append(el('code', {class: 'dsl-step-input', text: formatValue(step.input)}));
          if (step.expect) item.append(el('span', {class: 'dsl-step-expect', text: 'Expected ' + formatValue(step.expect)}));
          steps.append(item);
        }
        if (asArray(object.steps).length) nodes.push(el('h3', {class: 'dsl-subhead', text: tr('步骤','Steps')}), steps);
        return nodes;
      }
      case 'source': {
        const nodes = [el('p', {class: 'dsl-source-text', text: object.text || '(Empty source)'})];
        const cited = allEdges().filter(edge => edge.to === entry.id).map(edge => edge.from);
        if (cited.length) nodes.push(facts([['Referenced objects', cited.map(id => linkButton(id))]]));
        return nodes;
      }
      case 'capability': {
        return [facts([
          ['Capability type', object.kind],
          ['Target object', object.targetId ? linkButton(object.targetId) : null],
          ['Sources', asArray(object.basis).map(id => linkButton(id))],
        ])];
      }
      case 'hole': {
        const nodes = [facts([['State', t.term('review', object.status)], ['Question', t.narrative(object.question)], ['Target stage', object.targetStageId]])];
        const list = el('ul', {class: 'dsl-alternatives'});
        for (const alternative of asArray(object.alternatives)) {
          const item = el('li', {class: 'dsl-alternative'});
          item.append(el('strong', {text: t.narrative(alternative.label) || alternative.id}));
          if (alternative.consequence) item.append(el('p', {class: 'hci-muted', text: t.narrative(alternative.consequence)}));
          if (alternative.id === object.provisionalAlternativeId) item.append(el('span', {class: 'dsl-tag is-warn', text: 'Provisional'}));
          list.append(item);
        }
        nodes.push(el('h3', {class: 'dsl-subhead', text: 'Alternatives'}), list);
        if (object.resolution) nodes.push(facts([['Adopted value', object.resolution.value], ['Decision', object.resolution.decisionId ? linkButton(object.resolution.decisionId) : null]]));
        return nodes;
      }
      case 'decision': {
        return [facts([
          ['Resolves', object.holeId ? linkButton(object.holeId) : null],
          ['Adopted value', object.value],
          ['Authority', object.authority ? (object.authority.role || object.authority.source) : null],
          ['Recorded revision', object.atRevision],
          ['Description', t.narrative(object.note)],
        ])];
      }
      default: return [facts([['Object ID', entry.id]])];
    }
  }

  function sourceSection(entry) {
    const refs = [];
    const add = value => { for (const id of asArray(value)) if (typeof id === 'string' && !refs.includes(id)) refs.push(id); };
    add(entry.object.sourceRefs);
    if (entry.kind === 'hole') add(entry.object.basis);
    if (entry.kind === 'capability') add(entry.object.basis);
    if (entry.kind === 'decision') add(entry.object.basisSourceIds);
    if (!refs.length) return null;
    const wrap = el('section', {class: 'dsl-insp-section'}, el('h3', {text: 'Source evidence'}));
    const list = el('ul', {class: 'dsl-sources'});
    for (const id of refs) {
      const item = el('li', {}, linkButton(id));
      if (knowledgeIds.has(id)) item.append(el('span', {class: 'dsl-knowledge-tag', text: 'Knowledge'}));
      list.append(item);
    }
    wrap.append(list);
    if (refs.some(id => knowledgeIds.has(id))) {
      wrap.append(el('p', {class: 'dsl-knowledge-note', text: 'Knowledge materials: ' + (knowledgeNames.join(', ') || 'Attached materials')}));
    }
    return wrap;
  }

  function relationsSection(entry) {
    const edges = allEdges();
    const outgoing = edges.filter(edge => edge.from === entry.id);
    const incoming = edges.filter(edge => edge.to === entry.id);
    const wrap = el('section', {class: 'dsl-insp-section'}, el('h3', {text: 'Relationships and impact'}));
    if (!outgoing.length && !incoming.length) {
      wrap.append(el('p', {class: 'hci-muted', text: 'No direct relationships in the current view.'}));
      return wrap;
    }
    const group = (list, direction) => {
      const byKind = new Map();
      for (const edge of list) {
        if (!byKind.has(edge.kind)) byKind.set(edge.kind, []);
        byKind.get(edge.kind).push(edge);
      }
      for (const [kind, items] of byKind) {
        const ul = el('ul', {class: 'dsl-relations'});
        for (const edge of items) {
          const other = direction === 'out' ? edge.to : edge.from;
          const li = el('li', {class: 'dsl-relation'});
          li.append(el('span', {class: 'dsl-relation-direction', text: direction === 'out' ? '→' : '←'}));
          li.append(el('span', {class: 'dsl-relation-kind', text: DSL_EDGE_LABELS[kind] || kind}));
          li.append(linkButton(other));
          if (edge.count > 1) li.append(el('span', {class: 'dsl-tag', text: edge.count + ' evidence entries'}));
          if (edge.details.length) li.append(el('span', {class: 'dsl-relation-detail', text: edge.details.join(', ')}));
          ul.append(li);
        }
        wrap.append(el('h4', {class: 'dsl-relation-title', text: direction === 'out' ? 'Direct dependencies' : 'Reverse impact'}), ul);
      }
    };
    group(outgoing, 'out');
    group(incoming, 'in');
    return wrap;
  }

  function interpretationTrace(entry) {
    const clauses = new Map(asArray(view.ledger?.clauses).map(clause => [clause.id, clause]));
    const matches = asArray(view.ledger?.obligations).filter(obligation => {
      if (!asArray(obligation.objectRefs).length || !clauses.has(obligation.clauseId)) return false;
      return obligation.objectRefs.includes(entry.id) || (entry.kind === 'source' && asArray(obligation.basis).includes(entry.id));
    });
    if (!matches.length) return null;
    const section = el('section', {class: 'dsl-insp-section dsl-interpretation-trace', 'data-testid': 'dsl-interpretation-trace'},
      el('h3', {text: t.ui('trace.title')}));
    for (const obligation of matches) {
      const original = clauses.get(obligation.clauseId).text;
      const display = t.narrative(obligation.text);
      const meanings = el('dl', {class: 'dsl-trace-text'});
      meanings.append(el('dt', {text: t.ui('trace.original')}), el('dd', {'data-testid': 'dsl-trace-original', text: original}),
        el('dt', {text: t.ui('trace.canonical')}), el('dd', {lang: 'en', 'data-testid': 'dsl-trace-canonical', text: obligation.text}));
      if (display !== obligation.text) meanings.append(el('dt', {text: t.ui('trace.display')}),
        el('dd', {'data-testid': 'dsl-trace-translation', text: display}));
      const detail = el('details', {class: 'dsl-trace-clause'});
      detail.append(el('summary', {text: `${obligation.clauseId} · ${t.term('review', obligation.status)}`}), meanings,
        facts([[t.ui('trace.objects'), obligation.objectRefs.map(id => linkButton(id))]]));
      section.append(detail);
    }
    return section;
  }

  function renderInspector() {
    const id = inspectedId();
    if (id === renderedInspectionId) return;
    if (pinnedInspection?.id === id && id === state.selectedId) {
      inspector.replaceChildren(...pinnedInspection.nodes);
      inspector.scrollTop = pinnedInspection.scrollTop;
      pinnedInspection = null;
      renderedInspectionId = id;
      return;
    }
    if (renderedInspectionId === state.selectedId && id !== state.selectedId) {
      pinnedInspection = {id: state.selectedId, nodes: [...inspector.childNodes], scrollTop: inspector.scrollTop};
    }
    renderedInspectionId = id;
    inspector.replaceChildren();
    inspector.scrollTop = 0;
    const entry = objects.get(id);
    if (!entry) {
      renderSummary();
      return;
    }
    const headRow = el('div', {class: 'dsl-insp-head'});
    headRow.append(el('span', {class: 'dsl-card-kind' + toneClass(entry.kind), text: kindLabel(entry.kind)}));
    const copy = el('button', {type: 'button', class: 'dsl-copy', 'data-testid': 'dsl-copy-id', title: 'Copy object ID', text: 'Copy ID'});
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(entry.id); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Copy failed'; }
    });
    headRow.append(copy);
    inspector.append(headRow);
    inspector.append(el('h2', {tabindex: '-1', 'data-canonical-label': entry.label || entry.id, text: entryLabel(entry)}));
    inspector.append(el('code', {class: 'dsl-id', text: entry.id}));
    const unit = unitsById.get(entry.id);
    if (unit) inspector.append(changeSection(unit));
    else {
      const childUnits = (change?.units ?? []).filter(item => item.parentId === entry.id);
      if (childUnits.length) inspector.append(childChangeSection(childUnits));
    }
    if (entry.kind === 'field' || entry.kind === 'inputField') inspector.append(...fieldDetail(entry));
    else inspector.append(...objectDetails(entry));
    const trace = interpretationTrace(entry);
    if (trace) inspector.append(trace);
    const sources = sourceSection(entry);
    if (sources) inspector.append(sources);
    inspector.append(relationsSection(entry));
  }

  function renderSummary() {
    inspector.append(el('h2', {text: 'Semantic inspector'}));
    inspector.append(el('p', {class: 'hci-muted', text: tr('悬停或选中卡片可查看详情和直接关系。也可以选择源码块。','Hover or select a graph card to inspect its details and direct relationships. Source blocks can also be selected.')}));
    const legend = el('ul', {class: 'dsl-legend'});
    for (const kind of EDGE_LEGEND) {
      legend.append(el('li', {}, el('span', {class: 'dsl-legend-line is-' + kind}), el('span', {text: DSL_EDGE_LABELS[kind] || kind})));
    }
    const counts = el('dl', {class: 'dsl-facts'});
    for (const item of summarizeView(view)) counts.append(el('dt', {text: item.label}), el('dd', {text: String(item.value)}));
    inspector.append(el('details', {class: 'dsl-disclosure dsl-model-details'}, el('summary', {text: 'Model details'}),
      el('section', {class: 'dsl-insp-section'}, el('h3', {text: 'Relationship legend'}), legend),
      el('section', {class: 'dsl-insp-section'}, el('h3', {text: 'Object counts'}), counts)));
  }

  /* ---------------- 搜索与事件 ---------------- */

  function renderSearch() {
    const term = state.query.trim().toLowerCase();
    searchResults.replaceChildren();
    if (!term) return;
    const matches = [];
    for (const entry of objects.values()) {
      if (entry.kind === 'field' || entry.kind === 'inputField') continue;
      const label = `${entryLabel(entry)} ${entry.label || ''}`.toLowerCase();
      const id = (entry.id || '').toLowerCase();
      const hay = label + ' ' + id + ' ' + kindLabel(entry.kind).toLowerCase();
      if (!hay.includes(term)) continue;
      // 名称命中优先于 ID 命中；再按名称排序，保证搜索「发货」先给业务对象。
      const score = label === term ? 0 : label.startsWith(term) ? 1 : label.includes(term) ? 2 : id.includes(term) ? 3 : 4;
      matches.push({entry, score});
    }
    matches.sort((left, right) => left.score - right.score || String(left.entry.label).localeCompare(String(right.entry.label), 'en'));
    searchResults.append(el('p', {class: 'dsl-search-note', text: matches.length ? 'Found ' + matches.length + ' objects' : 'No matching objects'}));
    if (!matches.length) return;
    const list = el('ul', {class: 'dsl-search-list', role: 'listbox'});
    for (const {entry} of matches.slice(0, MAX_SEARCH)) {
      const button = el('button', {type: 'button', class: 'dsl-search-item', role: 'option', 'data-testid': 'dsl-search-result-' + entry.id});
      button.append(el('span', {class: 'dsl-search-kind', text: kindLabel(entry.kind)}));
      button.append(el('span', {class: 'dsl-search-label', text: entryLabel(entry)}));
      button.append(el('span', {class: 'dsl-search-id', text: entry.id}));
      button.addEventListener('click', () => {
        searchInput.value = '';
        state.query = '';
        searchResults.replaceChildren();
        select(entry.id, {focus: true});
      });
      list.append(el('li', {role: 'presentation'}, button));
    }
    searchResults.append(list);
  }

  searchInput.addEventListener('input', () => { state.query = searchInput.value; renderSearch(); });
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Escape') { searchInput.value = ''; state.query = ''; searchResults.replaceChildren(); }
    if (event.key === 'Enter') {
      const first = searchResults.querySelector('button');
      if (first) { event.preventDefault(); first.click(); }
    }
  });
  section.addEventListener('keydown', event => {
    if (event.key === 'Escape' && event.target.tagName !== 'INPUT') { event.preventDefault(); select(''); }
  });

  let resizeFrame = 0;
  const observer = new ResizeObserver(() => {
    if (state.mode !== 'graph' || !state.autoFit) return;
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; fitScale(); });
  });
  observer.observe(stage);

  // 轮询轻量工作版本头：需求变化（同一项目、其它标签页或对话）后自动重新读取并展示新的语义差异。
  let pollTimer = 0;
  let polling = false;
  async function pollWorking() {
    if (polling || !getHead || typeof onRefresh !== 'function') return;
    polling = true;
    try {
      const head = await getHead();
      if (!section.isConnected) return;
      const hash = head && head.working ? head.working.hash : null;
      if (hash && hash !== view.working?.hash) onRefresh();
    } catch {
      // 轮询失败不打断阅读，下次再试。
    } finally {
      polling = false;
    }
  }
  if (getHead && typeof onRefresh === 'function') pollTimer = setInterval(pollWorking, 6000);

  syncChips();
  syncModeVisibility();
  renderStage();
  requestAnimationFrame(() => { if (state.autoFit) fitScale(); });

  return {
    destroy() {
      pinnedInspection = null;
      observer.disconnect();
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      if (pollTimer) clearInterval(pollTimer);
    },
  };
}
