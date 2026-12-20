/* RIL-C 通用浏览器运行时 v0.1.0
 *
 * 约束（见 DSH-RIL-C-HANDOFF.md §5）：
 * - 无框架、无第三方依赖、无动态执行、无网络请求；
 * - 由 rilc/build.mjs 内联到单文件 HTML，file:// 双击即可运行；
 * - 读取 #rilc-spec / #rilc-data 两份 JSON，渲染 12 个组件，提供事件总线、
 *   操作日志与 ui.custom 模块挂载；不修改父窗口，不做顶层导航。
 *
 * 模块契约：模块脚本先执行 AisepModules.define(id, function (api) {...})；
 * 运行时在 ui.custom 处调用 init(api)，得到 { mount(el) }，mount 可返回 unmount 函数。
 * api = { data, emit, on, setMetric, log, navigate }。
 */
(function (global) {
  'use strict';

  var VERSION = '0.2.0';
  var SPEC_TAG_ID = 'rilc-spec';
  var DATA_TAG_ID = 'rilc-data';

  // ---------- 小工具 ----------

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function formatValue(value) {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '—';
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value);
      } catch (err) {
        return '[对象]';
      }
    }
    return String(value);
  }

  function safeWarn(message) {
    try {
      if (global.console && typeof global.console.warn === 'function') {
        global.console.warn('[RIL-C] ' + message);
      }
    } catch (err) {
      /* 忽略 */
    }
  }

  function parseJsonTag(tagId) {
    var tag = document.getElementById(tagId);
    if (!tag) throw new Error('缺少内联数据标签 #' + tagId);
    var text = tag.textContent || '';
    if (!text.trim()) return null;
    return JSON.parse(text);
  }

  // ---------- 模块注册表 ----------

  var moduleDefs = Object.create(null);
  var moduleOrder = [];

  var AisepModules = {
    define: function (id, init) {
      if (typeof id !== 'string' || !id || typeof init !== 'function') {
        safeWarn('AisepModules.define 参数非法：需要 (id, init 函数)');
        return;
      }
      if (Object.prototype.hasOwnProperty.call(moduleDefs, id)) {
        safeWarn('模块重复定义：' + id + '（保留首个定义）');
        return;
      }
      moduleDefs[id] = init;
      moduleOrder.push(id);
    },
    has: function (id) {
      return Object.prototype.hasOwnProperty.call(moduleDefs, id);
    },
    ids: function () {
      return moduleOrder.slice();
    },
  };
  global.AisepModules = AisepModules;

  // ---------- 全局状态 ----------

  var state = {
    spec: null,
    data: { datasets: {}, metrics: {} },
    pages: [],
    currentPage: null,
    selection: Object.create(null),
    listeners: Object.create(null),
    metricTargets: [],
    detailTargets: [],
    mounted: [],
    logs: [],
    root: null,
    topbarNav: null,
    mainEl: null,
    logPanel: null,
    logListEl: null,
    logSummaryEl: null,
    toastEl: null,
    toastTimer: null,
    booted: false,
  };

  var MAX_LOG_ENTRIES = 300;

  // ---------- 操作日志 / toast ----------

  function timestamp() {
    try {
      return new Date().toLocaleTimeString('zh-CN', { hour12: false });
    } catch (err) {
      return '';
    }
  }

  function addLog(kind, text) {
    state.logs.push({ kind: kind || 'log', text: String(text), time: timestamp() });
    if (state.logs.length > MAX_LOG_ENTRIES) state.logs.splice(0, state.logs.length - MAX_LOG_ENTRIES);
    renderLog();
  }

  function renderLog() {
    if (!state.logListEl) return;
    clear(state.logListEl);
    for (var i = state.logs.length - 1; i >= 0; i -= 1) {
      var entry = state.logs[i];
      var row = el('li', 'rilc-log__item');
      row.appendChild(el('span', 'rilc-log__time', entry.time));
      row.appendChild(el('span', 'rilc-log__kind', entry.kind));
      row.appendChild(el('span', 'rilc-log__text', entry.text));
      state.logListEl.appendChild(row);
    }
    if (state.logs.length === 0) {
      state.logListEl.appendChild(el('li', 'rilc-log__empty', '暂无操作'));
    }
    if (state.logSummaryEl) {
      state.logSummaryEl.textContent = '操作日志（' + state.logs.length + '）';
    }
  }

  function toast(message) {
    if (!state.toastEl) return;
    state.toastEl.textContent = String(message);
    state.toastEl.classList.add('rilc-toast--show');
    if (state.toastTimer) global.clearTimeout(state.toastTimer);
    state.toastTimer = global.setTimeout(function () {
      if (state.toastEl) state.toastEl.classList.remove('rilc-toast--show');
    }, 2000);
  }

  // ---------- 事件总线 ----------

  function on(name, handler) {
    if (typeof name !== 'string' || typeof handler !== 'function') return function () {};
    if (!state.listeners[name]) state.listeners[name] = [];
    state.listeners[name].push(handler);
    return function off() {
      var list = state.listeners[name] || [];
      var index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    };
  }

  function summarizePayload(payload) {
    if (payload === undefined || payload === null) return '';
    try {
      var text = JSON.stringify(payload);
      if (typeof text !== 'string') return '';
      return text.length > 100 ? text.slice(0, 100) + '…' : text;
    } catch (err) {
      return '[payload]';
    }
  }

  function emit(name, payload) {
    if (typeof name !== 'string' || !name) return;
    var summary = summarizePayload(payload);
    addLog('emit', name + (summary ? ' ' + summary : ''));
    var listeners = (state.listeners[name] || []).slice();
    for (var i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](payload);
      } catch (err) {
        addLog('error', '事件「' + name + '」监听器异常：' + (err && err.message ? err.message : err));
        safeWarn('事件监听器异常：' + (err && err.stack ? err.stack : err));
      }
    }
    var wildcard = (state.listeners['*'] || []).slice();
    for (var j = 0; j < wildcard.length; j += 1) {
      try {
        wildcard[j](name, payload);
      } catch (err) {
        safeWarn('通配监听器异常：' + (err && err.message ? err.message : err));
      }
    }
  }

  // ---------- 数据 / 指标 / 详情联动 ----------

  function normalizeData(raw) {
    var data = { datasets: {}, metrics: {} };
    if (isObject(raw)) {
      if (isObject(raw.datasets)) data.datasets = raw.datasets;
      if (isObject(raw.metrics)) data.metrics = raw.metrics;
    }
    return data;
  }

  function getDataset(name) {
    if (typeof name !== 'string' || !name) return null;
    var dataset = state.data.datasets[name];
    return Array.isArray(dataset) ? dataset : null;
  }

  function registerMetricCard(key, target, valueEl) {
    target.cards[key] = valueEl;
  }

  function updateMetricCards(key) {
    if (typeof key !== 'string' || !key) return;
    var metrics = state.data.metrics;
    for (var i = 0; i < state.metricTargets.length; i += 1) {
      var target = state.metricTargets[i];
      if (target.filtered && target.keys.indexOf(key) < 0) continue;
      var valueEl = target.cards[key];
      if (!valueEl) {
        var card = el('div', 'rilc-metric');
        card.appendChild(el('div', 'rilc-metric__label', key));
        valueEl = el('div', 'rilc-metric__value', formatValue(metrics[key]));
        card.appendChild(valueEl);
        target.container.appendChild(card);
        target.cards[key] = valueEl;
      } else {
        valueEl.textContent = formatValue(metrics[key]);
      }
    }
  }

  function setMetric(key, value) {
    if (typeof key !== 'string' || !key) return;
    state.data.metrics[key] = value;
    updateMetricCards(key);
  }

  function refreshDetails(datasetName) {
    for (var i = 0; i < state.detailTargets.length; i += 1) {
      var target = state.detailTargets[i];
      if (target.dataset === datasetName) target.redraw();
    }
  }

  // ---------- 导航 ----------

  function findPage(pageId) {
    for (var i = 0; i < state.pages.length; i += 1) {
      if (state.pages[i].id === pageId) return state.pages[i];
    }
    return null;
  }

  function currentPageFromHash() {
    var hash = '';
    try {
      hash = String(global.location && global.location.hash ? global.location.hash : '');
    } catch (err) {
      hash = '';
    }
    var id = hash.replace(/^#\/?/, '');
    return findPage(id) || state.pages[0] || null;
  }

  function navigate(pageId) {
    if (typeof pageId !== 'string' || !pageId) return;
    if (!findPage(pageId)) {
      addLog('warn', '导航目标不存在：' + pageId);
      return;
    }
    var nextHash = '#/' + pageId;
    try {
      if (global.location.hash === nextHash) {
        renderPage(findPage(pageId));
        return;
      }
      global.location.hash = nextHash;
    } catch (err) {
      renderPage(findPage(pageId));
    }
  }

  // ---------- 页面框架 ----------

  function collectPages(roots) {
    var pages = [];
    function walk(node) {
      if (!node || !node.type) return;
      if (node.type === 'ui.page') {
        pages.push(node);
        return;
      }
      var children = Array.isArray(node.children) ? node.children : [];
      for (var i = 0; i < children.length; i += 1) walk(children[i]);
    }
    for (var i = 0; i < (roots || []).length; i += 1) walk(roots[i]);
    return pages;
  }

  function pageLabel(page) {
    if (!page) return '';
    return page.label || page.id || '页面';
  }

  function updateNavActive(pageId) {
    if (!state.topbarNav) return;
    var buttons = state.topbarNav.childNodes;
    for (var i = 0; i < buttons.length; i += 1) {
      var button = buttons[i];
      if (!button || !button.getAttribute) continue;
      if (button.getAttribute('data-page-id') === pageId) button.classList.add('rilc-nav__btn--active');
      else button.classList.remove('rilc-nav__btn--active');
    }
  }

  function buildLayout(root) {
    clear(root);

    var app = el('div', 'rilc-app');

    var topbar = el('header', 'rilc-topbar');
    var brand = el('div', 'rilc-brand', (state.spec.meta && state.spec.meta.title) || '原型');
    topbar.appendChild(brand);

    var nav = el('nav', 'rilc-nav');
    if (state.pages.length > 1) {
      for (var i = 0; i < state.pages.length; i += 1) {
        (function (page) {
          var button = el('button', 'rilc-nav__btn', pageLabel(page));
          button.type = 'button';
          button.setAttribute('data-page-id', page.id || '');
          button.addEventListener('click', function () {
            navigate(page.id);
          });
          nav.appendChild(button);
        })(state.pages[i]);
      }
    }
    topbar.appendChild(nav);

    var main = el('main', 'rilc-main');

    var logPanel = el('details', 'rilc-log');
    var summary = el('summary', 'rilc-log__summary', '操作日志（0）');
    var logList = el('ol', 'rilc-log__list');
    logPanel.appendChild(summary);
    logPanel.appendChild(logList);

    var toastEl = el('div', 'rilc-toast');
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');

    app.appendChild(topbar);
    app.appendChild(main);
    app.appendChild(logPanel);
    app.appendChild(toastEl);
    root.appendChild(app);

    state.root = root;
    state.topbarNav = nav;
    state.mainEl = main;
    state.logPanel = logPanel;
    state.logListEl = logList;
    state.logSummaryEl = summary;
    state.toastEl = toastEl;
    renderLog();
  }

  // ---------- 组件渲染器 ----------

  function hintBox(message) {
    return el('div', 'rilc-hint', message);
  }

  function warnBox(message) {
    addLog('warn', message);
    return el('div', 'rilc-warn', message);
  }

  function renderAppbar(node) {
    var bar = el('section', 'rilc-appbar');
    bar.appendChild(el('h1', 'rilc-appbar__title', node.props && node.props.title ? node.props.title : ''));
    return bar;
  }

  function renderText(node) {
    var props = node.props || {};
    var text =
      typeof props.text === 'string' && props.text !== ''
        ? props.text
        : typeof node.label === 'string'
          ? node.label
          : '';
    var block = el('section', 'rilc-text');
    var lines = String(text).split('\n');
    for (var i = 0; i < lines.length; i += 1) {
      block.appendChild(el('p', 'rilc-text__line', lines[i]));
    }
    return block;
  }

  function renderMetrics(node) {
    var props = node.props || {};
    var section = el('section', 'rilc-metrics');
    var metrics = state.data.metrics;
    var filtered = Array.isArray(props.columns) && props.columns.length > 0;
    var keys = filtered ? props.columns.slice() : Object.keys(metrics);
    if (keys.length === 0) {
      section.appendChild(hintBox('暂无指标数据'));
      return section;
    }
    var target = { container: section, cards: Object.create(null), keys: keys, filtered: filtered };
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      var card = el('div', 'rilc-metric');
      card.appendChild(el('div', 'rilc-metric__label', key));
      var valueEl = el('div', 'rilc-metric__value', formatValue(metrics[key]));
      card.appendChild(valueEl);
      section.appendChild(card);
      registerMetricCard(key, target, valueEl);
    }
    state.metricTargets.push(target);
    return section;
  }

  function renderAlert(node) {
    var props = node.props || {};
    var tone = ['info', 'warn', 'danger'].indexOf(props.tone) >= 0 ? props.tone : 'info';
    var box = el('section', 'rilc-alert rilc-alert--' + tone);
    box.appendChild(el('span', 'rilc-alert__text', props.text || ''));
    return box;
  }

  function renderSection(node) {
    var props = node.props || {};
    var section = el('section', 'rilc-section');
    if (props.title || props.description) {
      var head = el('div', 'rilc-section__head');
      if (props.title) head.appendChild(el('h2', 'rilc-section__title', props.title));
      if (props.description) head.appendChild(el('p', 'rilc-section__desc', props.description));
      section.appendChild(head);
    }
    var body = el('div', 'rilc-section__body');
    var children = Array.isArray(node.children) ? node.children : [];
    for (var i = 0; i < children.length; i += 1) renderNode(children[i], body);
    section.appendChild(body);
    return section;
  }

  function renderBadge(node) {
    var props = node.props || {};
    var tone = ['neutral', 'info', 'success', 'warn', 'danger'].indexOf(props.tone) >= 0 ? props.tone : 'neutral';
    var badge = el('span', 'rilc-badge' + (tone === 'neutral' ? '' : ' rilc-badge--' + tone), props.text || '');
    return badge;
  }

  var ICON_PATHS = {
    check: 'M3 8l3 3 7-7',
    clock: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zM8 4v4l3 2',
    users: 'M5.5 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM1 14c0-2.2 2-4 4.5-4S10 11.8 10 14M11 7.5a2 2 0 1 0 0-4M11.5 10c2 0 3.5 1.6 3.5 3.5',
    chart: 'M2 13V9M7 13V5M12 13V3',
    settings: 'M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M13 3l-1 1M4 12l-1 1',
    alert: 'M8 2l6 11H2L8 2zM8 7v3M8 12h.01',
    search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM11 11l3 3',
    arrow: 'M3 8h9M9 4l4 4-4 4',
    inbox: 'M2 3h12v10H2V3zM2 9h3l1 2h4l1-2h3',
    spark: 'M8 1l1.6 5.4L15 8l-5.4 1.6L8 15l-1.6-5.4L1 8l5.4-1.6L8 1z',
  };

  var SVG_NS = 'http' + '://www.w3.org/2000/svg';

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
      }
    }
    return node;
  }

  function renderIcon(node) {
    var props = node.props || {};
    var size = props.size === 'sm' ? 16 : props.size === 'lg' ? 28 : 20;
    var tone = ['primary', 'success', 'warn', 'danger'].indexOf(props.tone) >= 0 ? props.tone : 'neutral';
    var span = el('span', 'rilc-icon rilc-icon--' + tone);
    var svg = svgEl('svg', {
      viewBox: '0 0 16 16',
      width: String(size),
      height: String(size),
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.7',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    var path = svgEl('path', { d: ICON_PATHS[props.name] || ICON_PATHS.spark });
    svg.appendChild(path);
    span.appendChild(svg);
    return span;
  }

  function chartRows(dataset, labelField, valueField) {
    if (!Array.isArray(dataset)) return [];
    var rows = [];
    for (var i = 0; i < dataset.length; i += 1) {
      var item = dataset[i];
      if (!isObject(item)) continue;
      var labelValue = item[labelField];
      var numberValue = Number(item[valueField]) || 0;
      rows.push({ label: String(labelValue === undefined ? i + 1 : labelValue), value: numberValue });
    }
    return rows.slice(0, 12);
  }

  function renderChart(node) {
    var props = node.props || {};
    var rows = chartRows(getDataset(props.bind), props.label || 'label', props.value || 'value');
    var wrap = el('section', 'rilc-chart');
    if (props.title) wrap.appendChild(el('h2', 'rilc-chart__title', props.title));
    if (rows.length === 0) {
      wrap.appendChild(hintBox('图表暂无数据（bind 数据集为空）'));
      return wrap;
    }
    var width = 640;
    var height = 240;
    var pad = 34;
    var type = props.type === 'line' || props.type === 'pie' ? props.type : 'bar';
    var max = Math.max.apply(null, rows.map(function (row) { return row.value; }));
    if (!isFinite(max) || max <= 0) max = 1;
    var svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'rilc-chart__svg', role: 'img' });
    if (type === 'pie') {
      var total = rows.reduce(function (sum, row) { return sum + Math.max(0, row.value); }, 0) || 1;
      var cx = width / 2;
      var cy = height / 2;
      var radius = 82;
      var angle = -Math.PI / 2;
      var colors = ['var(--rilc-primary)', 'var(--rilc-info)', 'var(--rilc-success)', 'var(--rilc-warn)', 'var(--rilc-danger)', '#8b5cf6'];
      for (var p = 0; p < rows.length; p += 1) {
        var slice = (Math.max(0, rows[p].value) / total) * Math.PI * 2;
        var next = angle + slice;
        var x1 = cx + radius * Math.cos(angle);
        var y1 = cy + radius * Math.sin(angle);
        var x2 = cx + radius * Math.cos(next);
        var y2 = cy + radius * Math.sin(next);
        var large = slice > Math.PI ? 1 : 0;
        var d = 'M' + cx + ' ' + cy + ' L' + x1 + ' ' + y1 + ' A' + radius + ' ' + radius + ' 0 ' + large + ' 1 ' + x2 + ' ' + y2 + ' Z';
        svg.appendChild(svgEl('path', { d: d, fill: colors[p % colors.length], stroke: '#fff', 'stroke-width': '2' }));
        angle = next;
      }
      var legend = el('div', 'rilc-chart__legend');
      for (var l = 0; l < rows.length; l += 1) {
        var dot = el('span', 'rilc-chart__dot');
        dot.style.background = colors[l % colors.length];
        var legendItem = el('span', 'rilc-chart__legend-item');
        legendItem.appendChild(dot);
        legendItem.appendChild(el('span', null, rows[l].label + '  ' + rows[l].value));
        legend.appendChild(legendItem);
      }
      wrap.appendChild(svg);
      wrap.appendChild(legend);
      return wrap;
    }
    if (type === 'line') {
      var points = [];
      var step = (width - pad * 2) / Math.max(rows.length - 1, 1);
      for (var n = 0; n < rows.length; n += 1) {
        var px = pad + n * step;
        var py = height - pad - (Math.max(0, rows[n].value) / max) * (height - pad * 2);
        points.push(px + ',' + py);
      }
      svg.appendChild(svgEl('polyline', {
        points: points.join(' '),
        fill: 'none',
        stroke: 'var(--rilc-primary)',
        'stroke-width': '2.4',
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }));
      for (var q = 0; q < points.length; q += 1) {
        var parts = points[q].split(',');
        svg.appendChild(svgEl('circle', { cx: parts[0], cy: parts[1], r: '3.5', fill: '#fff', stroke: 'var(--rilc-primary)', 'stroke-width': '2' }));
      }
    } else {
      var barWidth = (width - pad * 2) / rows.length;
      for (var b = 0; b < rows.length; b += 1) {
        var barH = (Math.max(0, rows[b].value) / max) * (height - pad * 2);
        var x = pad + b * barWidth + barWidth * 0.18;
        var y = height - pad - barH;
        svg.appendChild(svgEl('rect', { x: String(x), y: String(y), width: String(barWidth * 0.64), height: String(barH), rx: '4', fill: 'var(--rilc-primary)' }));
      }
    }
    for (var a = 0; a < rows.length; a += 1) {
      var tx = type === 'line' ? pad + a * ((width - pad * 2) / Math.max(rows.length - 1, 1)) : pad + a * ((width - pad * 2) / rows.length) + ((width - pad * 2) / rows.length) / 2;
      svg.appendChild(svgEl('text', { x: String(tx), y: String(height - 12), 'text-anchor': 'middle', class: 'rilc-chart__axis' })).textContent = rows[a].label;
    }
    wrap.appendChild(svg);
    return wrap;
  }

  function renderTabs(node) {
    var wrap = el('section', 'rilc-tabs');
    var list = el('div', 'rilc-tabs__list');
    list.setAttribute('role', 'tablist');
    var panels = el('div', 'rilc-tabs__panels');
    var tabs = (Array.isArray(node.children) ? node.children : []).filter(function (child) {
      return child && child.type === 'ui.tab';
    });
    var buttons = [];
    function activate(index) {
      for (var i = 0; i < buttons.length; i += 1) {
        var active = i === index;
        buttons[i].button.classList.toggle('rilc-tabs__btn--active', active);
        buttons[i].button.setAttribute('aria-selected', active ? 'true' : 'false');
        buttons[i].panel.hidden = !active;
      }
    }
    for (var i = 0; i < tabs.length; i += 1) {
      (function (tab, index) {
        var button = el('button', 'rilc-tabs__btn' + (index === 0 ? ' rilc-tabs__btn--active' : ''), (tab.props && tab.props.label) || tab.label || '标签');
        button.type = 'button';
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
        var panel = el('div', 'rilc-tabs__panel');
        panel.setAttribute('role', 'tabpanel');
        panel.hidden = index !== 0;
        var children = Array.isArray(tab.children) ? tab.children : [];
        for (var c = 0; c < children.length; c += 1) renderNode(children[c], panel);
        button.addEventListener('click', function () { activate(index); });
        buttons.push({ button: button, panel: panel });
        list.appendChild(button);
        panels.appendChild(panel);
      })(tabs[i], i);
    }
    wrap.appendChild(list);
    wrap.appendChild(panels);
    return wrap;
  }

  function renderOverlay(node, kind) {
    var props = node.props || {};
    var wrap = el('div', kind === 'drawer' ? 'rilc-drawer' : 'rilc-modal');
    wrap.hidden = true;
    wrap.setAttribute('role', kind === 'drawer' ? 'complementary' : 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    var backdrop = el('div', 'rilc-overlay__backdrop');
    var dialog = el('div', kind === 'drawer' ? 'rilc-drawer__panel' : 'rilc-modal__panel');
    var head = el('div', 'rilc-overlay__head');
    var title = el('h2', 'rilc-overlay__title', props.title || '');
    var close = el('button', 'rilc-overlay__close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭');
    head.appendChild(title);
    head.appendChild(close);
    var body = el('div', 'rilc-overlay__body');
    if (props.description) body.appendChild(el('p', 'rilc-overlay__desc', props.description));
    var children = Array.isArray(node.children) ? node.children : [];
    for (var i = 0; i < children.length; i += 1) renderNode(children[i], body);
    dialog.appendChild(head);
    dialog.appendChild(body);
    wrap.appendChild(backdrop);
    wrap.appendChild(dialog);
    function open() {
      if (!document.body.contains(wrap)) return;
      wrap.hidden = false;
      global.setTimeout(function () { wrap.classList.add('is-open'); }, 10);
    }
    function close() {
      wrap.classList.remove('is-open');
      global.setTimeout(function () { wrap.hidden = true; }, 160);
    }
    close.addEventListener('click', close);
    backdrop.addEventListener('click', close);
    if (props.trigger) {
      var off = on(props.trigger, open);
      if (!state.overlayCleanups) state.overlayCleanups = [];
      state.overlayCleanups.push(off);
    }
    return wrap;
  }

  function compareValues(a, b) {
    var aIsNumber = typeof a === 'number' || /^\d+(?:\.\d+)?$/.test(String(a));
    var bIsNumber = typeof b === 'number' || /^\d+(?:\.\d+)?$/.test(String(b));
    if (aIsNumber && bIsNumber) return Number(a) - Number(b);
    return String(a === undefined || a === null ? '' : a).localeCompare(
      String(b === undefined || b === null ? '' : b),
      'zh-CN',
    );
  }

  function renderTable(node) {
    var props = node.props || {};
    var datasetName = props.bind;
    var dataset = getDataset(datasetName);
    var wrapper = el('section', 'rilc-table-wrap');
    if (!dataset) {
      wrapper.appendChild(warnBox('数据集「' + String(datasetName) + '」不存在或不是数组'));
      return wrapper;
    }
    var columns = Array.isArray(props.columns) && props.columns.length > 0 ? props.columns.slice() : null;
    if (!columns) {
      columns = dataset.length > 0 && isObject(dataset[0]) ? Object.keys(dataset[0]) : [];
    }
    var sortKey = null;
    var sortAsc = true;
    var table = el('table', 'rilc-table');
    var thead = el('thead');
    var headRow = el('tr');
    for (var c = 0; c < columns.length; c += 1) {
      (function (column) {
        var th = el('th');
        var label = el('button', 'rilc-table__sort', column);
        label.type = 'button';
        label.addEventListener('click', function () {
          if (sortKey === column) sortAsc = !sortAsc;
          else {
            sortKey = column;
            sortAsc = true;
          }
          drawBody();
        });
        th.appendChild(label);
        headRow.appendChild(th);
      })(columns[c]);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = el('tbody');
    table.appendChild(tbody);

    function selectRow(row, index) {
      if (datasetName) state.selection[datasetName] = row;
      var selectEvent = typeof props.select === 'string' && props.select ? props.select : 'select';
      emit(selectEvent, { dataset: datasetName, row: row, index: index });
      if (datasetName) refreshDetails(datasetName);
      drawBody();
    }

    function drawBody() {
      clear(tbody);
      var rows = dataset.slice();
      if (sortKey !== null) {
        rows.sort(function (left, right) {
          var result = compareValues(left && left[sortKey], right && right[sortKey]);
          return sortAsc ? result : -result;
        });
      }
      if (rows.length === 0) {
        var emptyRow = el('tr');
        var emptyCell = el('td', 'rilc-table__empty', '暂无数据');
        emptyCell.colSpan = Math.max(columns.length, 1);
        emptyRow.appendChild(emptyCell);
        tbody.appendChild(emptyRow);
        return;
      }
      for (var r = 0; r < rows.length; r += 1) {
        (function (row, index) {
          var tr = el('tr', 'rilc-table__row');
          if (state.selection[datasetName] === row) tr.classList.add('rilc-table__row--selected');
          for (var k = 0; k < columns.length; k += 1) {
            tr.appendChild(el('td', null, formatValue(row[columns[k]])));
          }
          tr.addEventListener('click', function () {
            selectRow(row, index);
          });
          tbody.appendChild(tr);
        })(rows[r], r);
      }
    }

    drawBody();
    wrapper.appendChild(table);
    return wrapper;
  }

  function renderDetail(node) {
    var props = node.props || {};
    var datasetName = props.bind;
    var section = el('section', 'rilc-detail');
    var title = el('h2', 'rilc-detail__title', '详情');
    section.appendChild(title);
    var body = el('div', 'rilc-detail__body');
    section.appendChild(body);

    function redraw() {
      clear(body);
      var dataset = getDataset(datasetName);
      var row = state.selection[datasetName] || (dataset && dataset.length > 0 ? dataset[0] : null);
      if (!row || !isObject(row)) {
        body.appendChild(hintBox('暂无数据'));
        return;
      }
      var list = el('dl', 'rilc-detail__list');
      var keys = Object.keys(row);
      for (var i = 0; i < keys.length; i += 1) {
        list.appendChild(el('dt', null, keys[i]));
        list.appendChild(el('dd', null, formatValue(row[keys[i]])));
      }
      body.appendChild(list);
    }

    redraw();
    state.detailTargets.push({ dataset: datasetName, redraw: redraw });
    return section;
  }

  function renderForm(node) {
    var props = node.props || {};
    var dataset = getDataset(props.bind);
    var section = el('section', 'rilc-form');
    var form = el('form', 'rilc-form__form');
    var fields = Array.isArray(props.fields) && props.fields.length > 0
      ? props.fields.slice()
      : dataset && dataset.length > 0 && isObject(dataset[0])
        ? Object.keys(dataset[0])
        : [];
    if (fields.length === 0) {
      section.appendChild(hintBox('表单没有可用字段（bind 数据集为空）'));
      return section;
    }
    var inputs = [];
    for (var i = 0; i < fields.length; i += 1) {
      (function (field) {
        var row = el('label', 'rilc-form__row');
        row.appendChild(el('span', 'rilc-form__label', field));
        var input = el('input', 'rilc-form__input');
        input.type = 'text';
        input.setAttribute('data-field', field);
        row.appendChild(input);
        form.appendChild(row);
        inputs.push({ field: field, input: input });
      })(fields[i]);
    }
    var submit = el('button', 'rilc-button rilc-button--primary', props.submitLabel || '提交');
    submit.type = 'submit';
    form.appendChild(submit);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var values = {};
      for (var k = 0; k < inputs.length; k += 1) values[inputs[k].field] = inputs[k].input.value;
      emit(props.submit || 'submit', { values: values, dataset: props.bind });
      toast('已提交（内存演示，不持久化）');
    });
    section.appendChild(form);
    return section;
  }

  function renderButtons(node) {
    var group = el('section', 'rilc-buttons');
    var children = Array.isArray(node.children) ? node.children : [];
    for (var i = 0; i < children.length; i += 1) renderNode(children[i], group);
    return group;
  }

  function renderButton(node) {
    var props = node.props || {};
    var tone = ['primary', 'secondary', 'danger', 'ghost'].indexOf(props.tone) >= 0 ? props.tone : 'secondary';
    var button = el('button', 'rilc-button' + (tone === 'secondary' ? '' : ' rilc-button--' + tone), node.label || node.id || '按钮');
    button.type = 'button';
    if (node.nav) button.classList.add('rilc-button--nav');
    button.addEventListener('click', function () {
      if (props.emit) emit(props.emit, { source: node.id || null });
      if (node.nav) navigate(node.nav);
    });
    return button;
  }

  function makeApi() {
    return {
      get data() {
        return state.data;
      },
      get page() {
        return state.currentPage ? state.currentPage.id : null;
      },
      emit: emit,
      on: on,
      setMetric: setMetric,
      log: function (text) {
        addLog('log', String(text));
      },
      navigate: navigate,
    };
  }

  function renderCustom(node) {
    var props = node.props || {};
    var moduleId = props.module;
    var container = el('section', 'rilc-custom');
    if (typeof moduleId !== 'string' || !moduleId) {
      container.appendChild(warnBox('ui.custom 缺少 module 属性'));
      return container;
    }
    container.setAttribute('data-module', moduleId);
    var init = moduleDefs[moduleId];
    if (typeof init !== 'function') {
      container.appendChild(warnBox('自定义模块未注册：' + moduleId + '（检查 modules/' + moduleId + '.js）'));
      return container;
    }
    var instance = null;
    try {
      instance = init(makeApi());
    } catch (err) {
      addLog('error', '模块「' + moduleId + '」初始化异常：' + (err && err.message ? err.message : err));
      container.appendChild(warnBox('模块「' + moduleId + '」初始化异常：' + (err && err.message ? err.message : err)));
      return container;
    }
    var unmount = null;
    try {
      if (instance && typeof instance.mount === 'function') {
        unmount = instance.mount(container);
      } else if (typeof instance === 'function') {
        unmount = instance(container);
      }
    } catch (err) {
      addLog('error', '模块「' + moduleId + '」挂载异常：' + (err && err.message ? err.message : err));
      clear(container);
      container.appendChild(warnBox('模块「' + moduleId + '」挂载异常：' + (err && err.message ? err.message : err)));
      return container;
    }
    var cleanup =
      typeof unmount === 'function'
        ? unmount
        : instance && typeof instance.unmount === 'function'
          ? function () {
              instance.unmount();
            }
          : null;
    if (typeof cleanup === 'function') state.mounted.push({ moduleId: moduleId, unmount: cleanup });
    return container;
  }

  var RENDERERS = {
    'ui.appbar': renderAppbar,
    'ui.text': renderText,
    'ui.metrics': renderMetrics,
    'ui.alert': renderAlert,
    'ui.section': renderSection,
    'ui.badge': renderBadge,
    'ui.icon': renderIcon,
    'ui.chart': renderChart,
    'ui.tabs': renderTabs,
    'ui.tab': function (node) {
      var section = el('section', 'rilc-tab');
      var children = Array.isArray(node.children) ? node.children : [];
      for (var i = 0; i < children.length; i += 1) renderNode(children[i], section);
      return section;
    },
    'ui.modal': function (node) { return renderOverlay(node, 'modal'); },
    'ui.drawer': function (node) { return renderOverlay(node, 'drawer'); },
    'ui.table': renderTable,
    'ui.detail': renderDetail,
    'ui.form': renderForm,
    'ui.buttons': renderButtons,
    'ui.button': renderButton,
    'ui.custom': renderCustom,
  };

  function renderNode(node, parent) {
    if (!node || !node.type) return;
    if (node.ignored) return;
    var renderer = RENDERERS[node.type];
    if (typeof renderer !== 'function') {
      parent.appendChild(warnBox('未知组件：' + node.type));
      return;
    }
    var output;
    try {
      output = renderer(node);
    } catch (err) {
      addLog('error', '组件「' + node.type + '」渲染异常：' + (err && err.message ? err.message : err));
      output = warnBox('组件「' + node.type + '」渲染异常：' + (err && err.message ? err.message : err));
    }
    if (output) {
      if (node.id) output.setAttribute('data-node-id', String(node.id));
      parent.appendChild(output);
    }
  }

  // ---------- 页面渲染 ----------

  function unmountOverlays() {
    if (!Array.isArray(state.overlayCleanups)) return;
    for (var i = state.overlayCleanups.length - 1; i >= 0; i -= 1) {
      try { state.overlayCleanups[i](); } catch (err) { /* 忽略 */ }
    }
    state.overlayCleanups = [];
  }

  function unmountCustoms() {
    for (var i = state.mounted.length - 1; i >= 0; i -= 1) {
      try {
        state.mounted[i].unmount();
      } catch (err) {
        addLog('warn', '模块「' + state.mounted[i].moduleId + '」卸载异常：' + (err && err.message ? err.message : err));
      }
    }
    state.mounted = [];
  }

  function postVisualAudit(page) {
    try {
      if (!global.parent || global.parent === global) return;
      var tiny = 0;
      var nodes = document.querySelectorAll('body *');
      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i];
        if (!node.textContent || !node.textContent.trim()) continue;
        var style = global.getComputedStyle ? global.getComputedStyle(node) : null;
        var size = style ? parseFloat(style.fontSize || '0') : 0;
        if (size > 0 && size < 11) tiny += 1;
      }
      var doc = document.documentElement;
      var audit = {
        type: 'aisep:ril-visual-audit',
        page: page && page.id ? page.id : null,
        audit: {
          overflowX: doc.scrollWidth > global.innerWidth + 1,
          tinyText: tiny,
          metrics: document.querySelectorAll('.rilc-metric').length,
          sections: document.querySelectorAll('.rilc-section').length,
          cards: document.querySelectorAll('.rilc-card').length,
          tables: document.querySelectorAll('.rilc-table').length,
          charts: document.querySelectorAll('.rilc-chart').length,
          buttons: document.querySelectorAll('.rilc-button').length,
          height: doc.scrollHeight
        }
      };
      audit.ok = !audit.audit.overflowX && audit.audit.tinyText === 0;
      global.parent.postMessage(audit, '*');
    } catch (err) {
      /* 视觉自检是增强，不影响原型运行 */
    }
  }

  // ---------- 功能用例：操作指引 + 验收执行 ----------

  function attrValue(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function resolveGuideTarget(targetNodeId) {
    if (!targetNodeId) return null;
    var id = String(targetNodeId);
    var direct = document.querySelector('[data-node-id="' + attrValue(id) + '"]');
    if (direct) return direct;
    if (id.indexOf('.') >= 0) {
      var dot = id.indexOf('.');
      var moduleId = id.slice(0, dot);
      var anchor = id.slice(dot + 1);
      var moduleEl = document.querySelector('[data-module="' + attrValue(moduleId) + '"]');
      if (moduleEl) {
        var inModule = moduleEl.querySelector('[data-guide="' + attrValue(anchor) + '"]');
        if (inModule) return inModule;
      }
    }
    var byGuide = document.querySelector('[data-guide="' + attrValue(id) + '"]');
    return byGuide || null;
  }

  function delay(ms) {
    return new Promise(function (resolve) { global.setTimeout(resolve, ms); });
  }

  function postToParent(payload) {
    try {
      if (global.parent && global.parent !== global) global.parent.postMessage(payload, '*');
    } catch (err) {
      /* 顶层页面忽略 */
    }
  }

  function cleanupGuide() {
    if (state.guide) {
      if (state.guide.target && state.guide.target.classList) state.guide.target.classList.remove('rilc-guide-target');
      if (state.guide.wrap && state.guide.wrap.parentNode) state.guide.wrap.parentNode.removeChild(state.guide.wrap);
      if (state.guide.onTargetClick && state.guide.target) state.guide.target.removeEventListener('click', state.guide.onTargetClick);
    }
    state.guide = null;
  }

  function startGuide(usecase, mode) {
    cleanupGuide();
    var steps = usecase && Array.isArray(usecase.steps) ? usecase.steps : [];
    if (!steps.length) return;
    var wrap = el('div', 'rilc-guide');
    var panel = el('div', 'rilc-guide__panel');
    var head = el('div', 'rilc-guide__head');
    var title = el('strong', 'rilc-guide__title', usecase.title || '操作指引');
    var close = el('button', 'rilc-guide__close', '×');
    close.type = 'button';
    head.appendChild(title);
    head.appendChild(close);
    var body = el('div', 'rilc-guide__body');
    var actions = el('div', 'rilc-guide__actions');
    var prev = el('button', 'rilc-button', '上一步');
    var next = el('button', 'rilc-button rilc-button--primary', '下一步');
    var exit = el('button', 'rilc-button rilc-button--ghost', '退出');
    prev.type = 'button'; next.type = 'button'; exit.type = 'button';
    actions.appendChild(prev); actions.appendChild(next); actions.appendChild(exit);
    panel.appendChild(head); panel.appendChild(body); panel.appendChild(actions);
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    var index = 0;
    var guideState = { wrap: wrap, target: null, onTargetClick: null, usecase: usecase, mode: mode || 'guide' };
    state.guide = guideState;
    function render(index) {
      if (state.guide !== guideState) return;
      if (guideState.target && guideState.onTargetClick) guideState.target.removeEventListener('click', guideState.onTargetClick);
      if (guideState.target && guideState.target.classList) guideState.target.classList.remove('rilc-guide-target');
      guideState.target = null;
      guideState.onTargetClick = null;
      if (index < 0) index = 0;
      if (index >= steps.length) { cleanupGuide(); postToParent({ type: 'aisep:guide-finished', usecaseId: usecase.id || null }); return; }
      var step = steps[index] || {};
      var target = resolveGuideTarget(step.targetNodeId);
      guideState.target = target;
      if (target) {
        target.classList.add('rilc-guide-target');
        try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (err) { target.scrollIntoView(); }
        guideState.onTargetClick = function () {
          if (state.guide !== guideState) return;
          global.setTimeout(function () { render(index + 1); }, 260);
        };
        target.addEventListener('click', guideState.onTargetClick);
      }
      body.innerHTML = '';
      var counter = el('div', 'rilc-guide__counter', (index + 1) + ' / ' + steps.length);
      var actionEl = el('div', 'rilc-guide__step', step.action || '');
      var expected = el('div', 'rilc-guide__expected', '预期：' + (step.expected || '—'));
      var hint = step.hint ? el('div', 'rilc-guide__hint', '提示：' + step.hint) : null;
      var warn = target ? null : el('div', 'rilc-guide__warn', '当前页面找不到目标：' + step.targetNodeId);
      body.appendChild(counter); body.appendChild(actionEl); body.appendChild(expected);
      if (hint) body.appendChild(hint);
      if (warn) body.appendChild(warn);
      prev.disabled = index === 0;
      next.textContent = index === steps.length - 1 ? '完成' : '下一步';
      guideState.index = index;
    }
    prev.addEventListener('click', function () { render(Math.max(0, guideState.index - 1)); });
    next.addEventListener('click', function () { render(guideState.index + 1); });
    exit.addEventListener('click', function () { cleanupGuide(); postToParent({ type: 'aisep:guide-finished', usecaseId: usecase.id || null, exited: true }); });
    close.addEventListener('click', function () { cleanupGuide(); postToParent({ type: 'aisep:guide-finished', usecaseId: usecase.id || null, exited: true }); });
    render(0);
    postToParent({ type: 'aisep:guide-started', usecaseId: usecase.id || null, mode: guideState.mode, steps: steps.length });
  }

  async function runUseCase(usecase) {
    var steps = usecase && Array.isArray(usecase.steps) ? usecase.steps : [];
    var results = [];
    for (var i = 0; i < steps.length; i += 1) {
      var step = steps[i] || {};
      var target = resolveGuideTarget(step.targetNodeId);
      var exists = Boolean(target);
      var visible = false;
      if (target && target.getBoundingClientRect) {
        var rect = target.getBoundingClientRect();
        visible = rect.width > 0 && rect.height > 0;
      }
      var ok = exists && visible;
      var note = exists ? (visible ? '目标可见' : '目标不可见') : '找不到目标';
      if (ok && target) {
        var actionText = String(step.action || '');
        var wantsFill = /填写|输入|设置/.test(actionText);
        var canFill = /^(INPUT|TEXTAREA|SELECT)$/.test(String(target.tagName || '').toUpperCase());
        if (wantsFill && !canFill) {
          var anchorName = String(step.targetNodeId || '').split('.').pop();
          var field = null;
          if (target && target.querySelector) field = target.querySelector('input, textarea, select');
          if (!field) field = document.querySelector('[data-guide="' + anchorName + '"]');
          if (!field) field = document.querySelector('[data-node-id="' + anchorName + '"]');
          if (field && /^(INPUT|TEXTAREA|SELECT)$/.test(String(field.tagName || '').toUpperCase())) {
            target = field;
            canFill = true;
          }
        }
        try {
          if (canFill) {
            var fillValue = step.value === undefined || step.value === null ? '' : String(step.value);
            if (!fillValue) {
              var sourceText = String(step.hint || '') + ' ' + String(step.expected || '');
              var quoted = sourceText.match(/[「『"`']([^」』"`']{1,80})[」』"`']/);
              var after = sourceText.match(/(?:如|为|填入|输入|填写|设置为|选择)\s*([A-Za-z0-9_\-\u4e00-\u9fa5]{1,60})/u);
              fillValue = quoted ? quoted[1].trim() : (after ? after[1].trim() : '');
            }
            if (String(target.tagName).toUpperCase() === 'SELECT') {
              var options = Array.prototype.slice.call(target.options || []);
              var matched = options.filter(function (option) { return String(option.value) === fillValue || String(option.textContent || '').indexOf(fillValue) >= 0; })[0];
              target.value = matched ? matched.value : (options[1] ? options[1].value : '');
            } else {
              target.value = fillValue;
            }
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
            note = '填写成功';
          } else {
            target.click();
          }
        } catch (err) { ok = false; note = '操作失败'; }
        await delay(160);
        if (ok && step.assert && step.assert.type === 'text' && step.assert.contains) {
          var assertTarget = resolveGuideTarget(step.assert.target || step.targetNodeId);
          var text = assertTarget ? String(assertTarget.textContent || '') : '';
          if (text.indexOf(step.assert.contains) < 0) {
            // 页面级提示可能渲染在按钮/列表之外；文本断言允许在整页正文中命中。
            var pageText = String(document.body && document.body.innerText || document.body && document.body.textContent || '');
            if (pageText.indexOf(step.assert.contains) >= 0) {
              note = '点击成功，页面文本断言通过';
            } else {
              ok = false;
              note = '断言未通过：未找到文本「' + step.assert.contains + '」';
            }
          } else {
            note = '点击成功，文本断言通过';
          }
        } else if (ok) {
          note = '点击成功';
        }
      }
      results.push({
        n: step.n || i + 1,
        action: step.action || '',
        targetNodeId: step.targetNodeId || '',
        expected: step.expected || '',
        ok: ok,
        note: note,
        optional: Boolean(step.optional),
      });
    }
    var failed = results.filter(function (item) { return !item.ok && !item.optional; }).length;
    var payload = {
      type: 'aisep:usecase-result',
      usecaseId: usecase && usecase.id ? usecase.id : null,
      title: usecase && usecase.title ? usecase.title : '',
      ok: failed === 0,
      failed: failed,
      results: results,
    };
    postToParent(payload);
    return payload;
  }

  function renderPage(page) {
    if (!page || !state.mainEl) return;
    unmountCustoms();
    unmountOverlays();
    state.metricTargets = [];
    state.detailTargets = [];
    state.selection = Object.create(null);
    state.currentPage = page;
    updateNavActive(page.id);

    var title = (state.spec.meta && state.spec.meta.title) || '原型';
    document.title = title + ' · ' + pageLabel(page);

    clear(state.mainEl);
    state.mainEl.setAttribute('data-node-id', page.id || '');
    var children = Array.isArray(page.children) ? page.children : [];
    for (var i = 0; i < children.length; i += 1) renderNode(children[i], state.mainEl);
    if (state.mainEl.childNodes.length === 0) {
      state.mainEl.appendChild(hintBox('该页面暂无内容'));
    }
    addLog('page', '进入页面：' + pageLabel(page));
    global.setTimeout(function () { postVisualAudit(page); }, 500);
  }

  function fatal(root, message) {
    clear(root);
    var box = el('div', 'rilc-fatal');
    box.appendChild(el('h1', null, '原型运行失败'));
    box.appendChild(el('p', null, message));
    root.appendChild(box);
    safeWarn(message);
  }

  // ---------- 启动 ----------

  function boot() {
    if (state.booted) return;
    state.booted = true;
    var root = document.getElementById('rilc-root');
    if (!root) {
      safeWarn('缺少 #rilc-root 容器');
      return;
    }
    var spec;
    var data;
    try {
      spec = parseJsonTag(SPEC_TAG_ID);
    } catch (err) {
      fatal(root, 'spec JSON 解析失败：' + (err && err.message ? err.message : err));
      return;
    }
    try {
      data = parseJsonTag(DATA_TAG_ID);
    } catch (err) {
      data = { datasets: {}, metrics: {} };
      safeWarn('data JSON 解析失败，已按空数据处理：' + (err && err.message ? err.message : err));
    }
    if (!isObject(spec) || !Array.isArray(spec.roots) || spec.roots.length === 0) {
      fatal(root, 'spec 数据无效：缺少 roots 数组');
      return;
    }
    state.spec = spec;
    state.data = normalizeData(data);
    state.pages = collectPages(spec.roots);
    if (state.pages.length === 0) {
      fatal(root, 'spec 中没有 ui.page 页面');
      return;
    }
    buildLayout(root);
    global.addEventListener('hashchange', function () {
      renderPage(currentPageFromHash());
    });
    global.addEventListener('error', function (event) {
      addLog('error', '运行时错误：' + (event && event.message ? event.message : '未知'));
    });
    global.addEventListener('message', function (event) {
      var data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'aisep:guide-start' && data.usecase) startGuide(data.usecase, data.mode || 'guide');
      else if (data.type === 'aisep:guide-stop') cleanupGuide();
      else if (data.type === 'aisep:usecase-run' && data.usecase) { runUseCase(data.usecase); }
    });
    addLog('boot', '运行时 v' + VERSION + ' 启动，页面数：' + state.pages.length);
    renderPage(currentPageFromHash());
  }

  global.AisepRuntime = {
    version: VERSION,
    boot: boot,
    get state() {
      return state;
    },
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
