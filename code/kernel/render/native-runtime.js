// AISEP Native Presentation (P) Runtime Renderer
// Zero domain literals, zero external dependencies.
// Binds strictly to window.aisep (caps, query, command) and applies P.overrides[] with zero-dead-zone addressing.
(() => {
  const specNode = document.getElementById('aisep-native-spec');
  const mount = document.getElementById('aisep-root');
  if (!specNode || !mount) return;
  const spec = JSON.parse(specNode.textContent || '{}');
  const { contract = {}, presentation = {}, labels = {}, lang = 'zh-CN', creatorRestrictedCommands = [] } = spec;
  const isEn = /^en(?:-|$)/iu.test(lang);

  const COLOR_TOKENS = {
    accent: 'var(--accent)', ink: '#0f172a', muted: '#64748b', indigo: '#4f46e5',
    blue: '#2563eb', emerald: '#059669', amber: '#d97706', rose: '#e11d48',
    purple: '#7c3aed', slate: '#334155', white: '#ffffff',
  };
  const BG_TOKENS = {
    transparent: 'transparent', surface: '#ffffff', subtle: '#f8fafc', dark: '#0f172a',
    'accent-soft': 'var(--accent-soft)', 'info-soft': '#eff6ff', 'success-soft': '#ecfdf5',
    'warning-soft': '#fffbeb', 'danger-soft': '#fef2f2',
  };
  const SIZE_TOKENS = { xs: '11px', sm: '12.5px', md: '14px', lg: '17px', xl: '21px', '2xl': '26px', '3xl': '34px' };
  const WEIGHT_TOKENS = { normal: '400', medium: '500', semibold: '600', bold: '750' };
  const RADIUS_TOKENS = { sharp: '4px', medium: '8px', soft: '14px', pill: '999px' };
  const WIDTH_TOKENS = { narrow: '180px', normal: '224px', wide: '280px' };
  const EDGE_COLORS = { info: '#2563eb', warning: '#f59e0b', danger: '#ef4444', success: '#10b981' };
  const CHART_PALETTE = ['#4f46e5', '#10b981', '#f59e0b', '#e11d48', '#0ea5e9', '#8b5cf6'];
  const HEX_RE = /^#[0-9a-f]{3,8}$/iu;

  const ui = {
    caps: { commands: [], queries: [] },
    rowsByQuery: new Map(),
    queryProblems: new Map(),
    queryInputs: new Map(),
    clearedQueries: new Set(),
    refreshing: false,
    queryBusy: new Set(),
    viewId: '',
    subsystemId: '',
    tabByNode: new Map(),
    stepByNode: new Map(),
    selectedTreeRow: new Map(),
    tableSearch: new Map(),
    tableFilter: new Map(),
    expandedSummaries: new Set(),
    formState: new Map(), // Preserve user input across re-renders & denials!
    dirtyForms: new Set(),
    rawMinuteFields: new Set(),
    fieldErrors: null,
    rejectedOverlay: null,
    overlay: null,
    banner: null,         // { tone, text }
    recovery: null,       // A read-only recovery, never a command to replay.
    unconfirmedForms: new Map(),
    unconfirmedActions: new Map(),
    busy: false,
  };
  let toastTimer = null;
  let capsLoaded = false;
  let capsUnavailable = false;
  let lastRoleKey = null;
  let refreshSequence = 0;
  let pointerDownInMount = false;
  let deferredFocusRender = false;
  let activeAutoRowActionsByEntity = new Map();
  let activeHoistedCreateNodes = [];
  let activeQueryFormTargets = new Map();
  const queryGenerations = new Map();

  function invalidateQuery(id) { queryGenerations.set(id, (queryGenerations.get(id) || 0) + 1); }

  function setBanner(next) {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    ui.banner = next;
    if (next && next.tone === 'ok') {
      toastTimer = setTimeout(() => {
        if (ui.banner === next) { ui.banner = null; render(); }
      }, 4200);
    }
  }

  function closeOverlay() {
    ui.overlay = null;
    ui.rejectedOverlay = null;
    if (ui.banner?.tone === 'danger') setBanner(null);
    render();
  }

  function humanizeId(id) {
    return String(id || '')
      .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
      .replace(/[_-]+/gu, ' ')
      .replace(/^\w/u, (c) => c.toUpperCase())
      .trim();
  }

  const presentationCommandLabels = (() => {
    const map = new Map();
    function scan(n) {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'button' && n.command && n.label && n.label !== n.command) map.set(n.command, n.label);
      if (n.type === 'form' && n.command && n.submitLabel && n.submitLabel !== n.command) map.set(n.command, n.submitLabel);
      if ((n.type === 'modal' || n.type === 'drawer') && n.content?.command && (n.triggerLabel || n.title)) {
        map.set(n.content.command, n.triggerLabel || n.title);
      }
      for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(n[k])) n[k].forEach(scan);
      if (n.content) scan(n.content);
      if (n.item) scan(n.item);
      if (Array.isArray(n.items)) n.items.forEach((t) => scan(t?.content));
      if (Array.isArray(n.steps)) n.steps.forEach((s) => scan(s?.content));
    }
    for (const v of presentation?.views || []) scan(v?.root);
    return map;
  })();

  function labelFor(group, id, fallback = id) {
    const v = labels?.[group]?.[id];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (v && typeof v === 'object') {
      const pick = isEn ? (v.en || v.zh || v.label) : (v.zh || v.en || v.label);
      if (typeof pick === 'string' && pick.trim()) return pick.trim();
    }
    if (group === 'commands' && presentationCommandLabels.has(id)) {
      return presentationCommandLabels.get(id);
    }
    if (group === 'commands' && fallback === id && /^[a-z][a-zA-Z0-9_]+$/u.test(String(id || ''))) {
      return humanizeId(id);
    }
    return fallback;
  }

  function queryDisplayLabel(id) {
    const explicit = labelFor('queries', id, '');
    if (explicit) return explicit;
    let found = '';
    function scan(n, containerTitle = '') {
      if (!n || typeof n !== 'object' || found) return;
      const title = n.type === 'card' && n.title ? n.title : containerTitle;
      if ((n.type === 'table' || n.type === 'repeat' || n.type === 'tree') && n.query === id && title) { found = title; return; }
      for (const key of ['children', 'items', 'steps']) if (Array.isArray(n[key])) n[key].forEach(child => scan(child?.content || child, title));
      if (n.content) scan(n.content, title);
      if (n.item) scan(n.item, title);
    }
    for (const view of presentation.views || []) scan(view.root);
    return found;
  }

  function navSvgIcon(index) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('class', 'dsl-nav-ico');
    svg.setAttribute('aria-hidden', 'true');
    const paths = [
      ['M2.5 4.5h11', 'M2.5 8h11', 'M2.5 11.5h7'],
      ['M3 3h4v4H3z', 'M9 3h4v4H9z', 'M3 9h4v4H3z', 'M9 9h4v4H9z'],
      ['M3 12.5V6.5l5-3.5 5 3.5v6', 'M6.5 12.5V9h3v3.5'],
      ['M2.5 4.5a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5z', 'M5.5 7h5', 'M5.5 10h3'],
    ];
    for (const d of paths[index % paths.length]) {
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function countForView(view) {
    let found = null;
    function scan(n) {
      if (!n || typeof n !== 'object' || found !== null) return;
      if ((n.type === 'table' || n.type === 'repeat' || n.type === 'tree') && n.query && ui.rowsByQuery.has(n.query)) {
        found = (ui.rowsByQuery.get(n.query) || []).length;
        return;
      }
      for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(n[k])) n[k].forEach(scan);
      if (n.content) scan(n.content);
      if (n.item) scan(n.item);
    }
    scan(view?.root);
    return found;
  }

  function formatError(err) {
    const code = err?.code || 'ERROR';
    const zhMap = {
      ROLE: '当前身份无权执行此操作。',
      GUARD: '不满足业务规则条件，操作已被拒绝，已保留您的输入。',
      INVARIANT: '操作会违反业务约束，已被拦截。',
      ENSURES: '执行结果未满足业务后置条件，已被拦截。',
      TARGET: '目标记录不存在或当前身份无权访问，请刷新后重试。',
      TYPE: '输入内容格式或范围不符合要求，请检查后重试。',
    };
    const enMap = {
      ROLE: 'Current role is not permitted to perform this action.',
      GUARD: 'Action denied by business rule; your input has been kept.',
      INVARIANT: 'Action blocked by business invariant.',
      ENSURES: 'Action blocked by postcondition check.',
      TARGET: 'Target record is missing or not visible to this identity.',
      TYPE: 'Invalid input type or range; please review and retry.',
    };
    return (isEn ? enMap[code] : zhMap[code]) || (isEn ? `Request failed (${code}).` : `操作未能完成（${code}）。`);
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) node.setAttribute(k, '');
      else node.setAttribute(k, String(v));
    }
    for (const c of Array.isArray(children) ? children : [children]) {
      if (c === undefined || c === null || c === false) continue;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    }
    return node;
  }

  function evalOp(actual, op, expected) {
    if (op === 'eq') return actual === expected;
    if (op === 'neq' || op === 'ne') return actual !== expected;
    if (op === 'lt') return Number(actual) < Number(expected);
    if (op === 'lte') return Number(actual) <= Number(expected);
    if (op === 'gt') return Number(actual) > Number(expected);
    if (op === 'gte') return Number(actual) >= Number(expected);
    return false;
  }

  function collectExistingIds(p) {
    const ids = new Set(['app']);
    function walk(n) {
      if (!n || typeof n !== 'object') return;
      if (n.id) ids.add(n.id);
      for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(n[k])) n[k].forEach(walk);
      for (const k of ['content', 'item']) if (n[k]) walk(n[k]);
      if (Array.isArray(n.items)) n.items.forEach((t) => walk(t?.content));
      if (Array.isArray(n.steps)) n.steps.forEach((s) => walk(s?.content));
    }
    for (const v of p?.views || []) {
      if (v?.id) ids.add(`view.${v.id}`);
      walk(v.root);
    }
    return ids;
  }

  const existingIds = collectExistingIds(presentation);
  const overridesList = Array.isArray(presentation.overrides) ? presentation.overrides : [];

  function resolveColor(v) { return typeof v === 'string' ? (COLOR_TOKENS[v] || (HEX_RE.test(v.trim()) ? v.trim() : undefined)) : undefined; }
  function resolveBg(v) { return typeof v === 'string' ? (BG_TOKENS[v] || (HEX_RE.test(v.trim()) ? v.trim() : undefined)) : undefined; }

  const PART_PREFIX_ZH = [
    ['View Header', '页头'],
    ['View Title', '页标题'],
    ['Card Header', '卡片头部'],
    ['Card Title', '卡片标题'],
    ['Card Subtitle', '卡片副标题'],
    ['Column Header', '表头'],
    ['Table Header', '表格头部'],
    ['Chart Title', '图表标题'],
    ['Chart Canvas', '图表画布'],
    ['Chart Grid', '图表网格'],
    ['Donut Total', '环形图总计'],
    ['Donut Canvas', '环形图画布'],
    ['Series Line', '折线系列'],
    ['Metric Label', '指标名称'],
    ['Metric Value', '指标数值'],
    ['Progress Label', '进度名称'],
    ['Progress Value', '进度数值'],
    ['Progress Bar', '进度条'],
    ['Workflow State', '流程状态'],
    ['Workflow Title', '流程标题'],
    ['Callout Title', '提示标题'],
    ['Callout Body', '提示正文'],
    ['Tree Node', '树节点'],
    ['Diff Comparison', '差异对比'],
    ['Diff Before', '对比前'],
    ['Diff After', '对比后'],
    ['App Brand', '应用品牌'],
    ['Sidebar Navigation', '左侧导航栏'],
    ['Top Navigation', '顶部导航栏'],
    ['Subsystem Bar', '子系统切换栏'],
    ['App Canvas', '应用画布'],
    ['Y Axis', '纵轴'],
    ['X Axis', '横轴'],
    ['Subsystem', '子系统'],
    ['Checkbox', '复选框'],
    ['Progress', '进度卡'],
    ['Workflow', '流程条'],
    ['Stepper', '步骤条'],
    ['Callout', '提示卡'],
    ['Metrics', '指标组'],
    ['Trigger', '弹窗按钮'],
    ['Column', '数据列'],
    ['Legend', '图例'],
    ['Submit', '提交按钮'],
    ['Button', '按钮'],
    ['Action', '操作按钮'],
    ['Metric', '指标卡'],
    ['Chart', '图表'],
    ['Table', '表格'],
    ['Badge', '状态徽章'],
    ['Label', '字段标签'],
    ['Input', '输入框'],
    ['Stack', '布局容器'],
    ['Point', '数据点'],
    ['Slice', '扇区'],
    ['Value', '数值'],
    ['Card', '卡片'],
    ['Form', '表单'],
    ['Grid', '网格布局'],
    ['Tabs', '标签页组'],
    ['Step', '步骤'],
    ['Tree', '树形列表'],
    ['Text', '文本'],
    ['List', '列表'],
    ['Nav', '导航项'],
    ['Tab', '标签页'],
    ['Bar', '柱条'],
  ];

  function localizePartLabel(rawLabel) {
    const text = String(rawLabel || '');
    if (isEn || !text) return text;
    for (const [enPrefix, zhPrefix] of PART_PREFIX_ZH) {
      if (text === enPrefix) return zhPrefix;
      if (text.startsWith(`${enPrefix} · `)) return `${zhPrefix} · ${text.slice(enPrefix.length + 3)}`;
      if (text.startsWith(`${enPrefix} (`)) return `${zhPrefix} ${text.slice(enPrefix.length + 1)}`;
    }
    return text;
  }

  function applyOverrides(dom, targetKey, labelText, semanticAnchor = null) {
    dom.dataset.dslTarget = targetKey;
    dom.dataset.dslLabel = localizePartLabel(labelText || targetKey);
    if (semanticAnchor) dom.dataset.dslAnchor = JSON.stringify(semanticAnchor);

    const hits = [];
    for (const ovr of overridesList) {
      if (!ovr?.style) continue;
      if (ovr.target === targetKey) { hits.push(ovr); continue; }
      const origBase = String(ovr.target || '').split('::')[0];
      if (existingIds.has(origBase)) continue;
      if (semanticAnchor && ovr.semanticAnchor) {
        const a = ovr.semanticAnchor;
        const match =
          (!a.query || a.query === semanticAnchor.query) &&
          (!a.field || a.field === semanticAnchor.field) &&
          (!a.filterKey || a.filterKey === semanticAnchor.filterKey) &&
          (!a.command || a.command === semanticAnchor.command) &&
          (!a.part || a.part === semanticAnchor.part) &&
          Boolean(a.query || a.field || a.command);
        if (match) hits.push(ovr);
      }
    }

    const isSvg = dom instanceof SVGElement;
    const svgTag = isSvg ? dom.tagName.toLowerCase() : '';
    const isViewHeader = !isSvg && dom.classList?.contains('dsl-view-header');
    const isCardHead = !isSvg && dom.classList?.contains('dsl-card-head');
    const isViewTitleTarget = /^view\.[^:]+::(?:header|title)$/u.test(String(targetKey || ''));
    for (const ovr of hits) {
      const s = ovr.style || {};
      const c = resolveColor(s.color);
      const bg = resolveBg(s.bg);
      if (isSvg) {
        if (svgTag === 'rect' || svgTag === 'path') {
          if (c || bg) dom.style.fill = c || bg;
          const bc = resolveColor(s.borderColor);
          if (bc) { dom.style.stroke = bc; dom.style.strokeWidth = '2'; }
        } else if (svgTag === 'polyline' || svgTag === 'line') {
          if (c) dom.style.stroke = c;
          if (s.fontWeight === 'bold') dom.style.strokeWidth = '4';
          if (s.italic === true) dom.style.strokeDasharray = '6 4';
        } else if (svgTag === 'circle') {
          if (c) { dom.style.stroke = c; dom.style.fill = c; }
          if (['xl', '2xl', '3xl'].includes(s.fontSize)) dom.setAttribute('r', '7');
        } else if (svgTag === 'text' || svgTag === 'g') {
          if (c) {
            dom.style.fill = c;
            if (svgTag === 'g') {
              dom.querySelectorAll('text').forEach((t) => { t.style.fill = c; });
              dom.querySelectorAll('line').forEach((l) => { l.style.stroke = c; });
            }
          }
          if (s.fontSize && SIZE_TOKENS[s.fontSize]) {
            dom.style.fontSize = SIZE_TOKENS[s.fontSize];
            if (svgTag === 'g') dom.querySelectorAll('text').forEach((t) => { t.style.fontSize = SIZE_TOKENS[s.fontSize]; });
          }
          if (s.fontWeight && WEIGHT_TOKENS[s.fontWeight]) {
            dom.style.fontWeight = WEIGHT_TOKENS[s.fontWeight];
            if (svgTag === 'g') dom.querySelectorAll('text').forEach((t) => { t.style.fontWeight = WEIGHT_TOKENS[s.fontWeight]; });
          }
        }
        continue;
      }
      if (c) {
        dom.style.color = c;
        if (isViewHeader || isViewTitleTarget) {
          dom.style.setProperty('--accent', c);
          dom.style.setProperty('--accent-ink', c);
        }
      }
      if (bg) {
        dom.style.backgroundColor = bg;
        if (isViewHeader && !dom.style.padding) dom.style.padding = '10px 14px';
      }
      if (s.fontSize && SIZE_TOKENS[s.fontSize]) {
        dom.style.fontSize = SIZE_TOKENS[s.fontSize];
        const heading = isViewHeader ? dom.querySelector('h1') : isCardHead ? dom.querySelector('h3') : null;
        if (heading && !heading.style.fontSize) heading.style.fontSize = SIZE_TOKENS[s.fontSize];
      }
      if (s.fontWeight && WEIGHT_TOKENS[s.fontWeight]) {
        dom.style.fontWeight = WEIGHT_TOKENS[s.fontWeight];
        const heading = isViewHeader ? dom.querySelector('h1') : isCardHead ? dom.querySelector('h3') : null;
        if (heading && !heading.style.fontWeight) heading.style.fontWeight = WEIGHT_TOKENS[s.fontWeight];
      }
      if (s.fontFamily === 'mono') dom.style.fontFamily = 'var(--font-mono)';
      if (s.fontFamily === 'sans') dom.style.fontFamily = 'var(--font-sans)';
      if (['left', 'center', 'right'].includes(s.align)) dom.style.textAlign = s.align;
      if (s.italic === true) dom.style.fontStyle = 'italic';
      if (s.underline === true) dom.style.textDecoration = 'underline';
      const bc = resolveColor(s.borderColor);
      if (bc) { dom.style.borderColor = bc; if (!dom.style.borderStyle) dom.style.border = `1px solid ${bc}`; }
      if (s.accentEdge && EDGE_COLORS[s.accentEdge]) dom.style.borderLeft = `3.5px solid ${EDGE_COLORS[s.accentEdge]}`;
      if (s.radius && RADIUS_TOKENS[s.radius]) dom.style.borderRadius = RADIUS_TOKENS[s.radius];
      if (s.width && WIDTH_TOKENS[s.width]) dom.style.width = WIDTH_TOKENS[s.width];
    }
    return dom;
  }

  function findCapQuery(id) { return (ui.caps.queries || []).find((q) => q.id === id); }
  function findCapCommand(id) { return (ui.caps.commands || []).find((c) => c.id === id); }
  function findContractQuery(id) { return (contract.queries || []).find((q) => q.id === id); }
  function findContractCommand(id) { return (contract.commands || []).find((c) => c.id === id); }

  // A positive capability for a command whose guard requires the creator is
  // evidence about this row. Missing capability is not evidence of another owner.
  function isProvenCreator(entity, row) {
    if (!entity || !Number.isSafeInteger(row?._id) || !row._createdBy) return false;
    return creatorRestrictedCommands.some(id => {
      const command = findContractCommand(id), cap = findCapCommand(id);
      return command?.target?.entity === entity && cap?.availability !== 'unavailable'
        && Array.isArray(cap?.ids) && cap.ids.includes(row._id);
    });
  }

  function isCommandAvailable(cmdId, row = null) {
    if (!cmdId) return false;
    const cap = findCapCommand(cmdId);
    if (!cap || cap.availability === 'unavailable' || cap.available === false) return false;
    if (row && Array.isArray(cap.ids) && !cap.ids.includes(row._id)) return false;
    return true;
  }

  // P visibility is a presentation restriction, not a replacement for Kernel authorization.
  // Only the host-provided current-session roles can satisfy a restriction.
  function roleVisible(roles) {
    if (roles == null) return true;
    if (!Array.isArray(roles)) return false;
    return roles.length === 0 || (Array.isArray(ui.caps.roles) && roles.some((role) => ui.caps.roles.includes(role)));
  }

  // Prune before collecting actions or lifting them out of their original containers.
  // Each ancestor is checked independently, including for identities with multiple roles.
  function visibleNode(node) {
    if (!node || typeof node !== 'object') return node;
    if (!roleVisible(node.visibleTo)) return null;
    const next = { ...node };
    for (const slot of ['children', 'headerActions', 'rowActions']) {
      if (Array.isArray(node[slot])) next[slot] = node[slot].map(visibleNode).filter(Boolean);
    }
    for (const slot of ['content', 'item']) {
      if (node[slot]) {
        next[slot] = visibleNode(node[slot]);
        if (!next[slot] && ((slot === 'content' && ['modal', 'drawer'].includes(node.type)) ||
          (slot === 'item' && node.type === 'repeat'))) return null;
      }
    }
    for (const slot of ['items', 'steps']) {
      if (Array.isArray(node[slot])) next[slot] = node[slot].flatMap((entry) => {
        if (!entry || !roleVisible(entry.visibleTo)) return [];
        const content = entry.content ? visibleNode(entry.content) : entry.content;
        return entry.content && !content ? [] : [{ ...entry, content }];
      });
    }
    if (node.type === 'card' && ((node.children || []).length || (node.headerActions || []).length) &&
      !(next.children || []).length && !(next.headerActions || []).length) return null;
    if (['stack', 'grid'].includes(node.type) && node.children?.length && !next.children.length) return null;
    if (node.type === 'tabs' && node.items?.length && !next.items.length) return null;
    if (node.type === 'stepper' && node.steps?.length && !next.steps.length) return null;
    return next;
  }

  function collectNodeCommands(node, out = new Set()) {
    if (!node) return out;
    if (typeof node === 'string') {
      if (node.trim()) out.add(node.trim());
      return out;
    }
    if (typeof node !== 'object') return out;
    if ((node.type === 'form' || node.type === 'button' || node.type === 'checkbox') && typeof node.command === 'string' && node.command.trim()) {
      out.add(node.command.trim());
    } else if (typeof node.command === 'string' && node.command.trim()) {
      out.add(node.command.trim());
    }
    if (typeof node.selectCommand === 'string' && node.selectCommand.trim()) {
      out.add(node.selectCommand.trim());
    }
    for (const k of ['children', 'headerActions', 'rowActions']) {
      if (Array.isArray(node[k])) node[k].forEach((c) => collectNodeCommands(c, out));
    }
    for (const k of ['content', 'item']) {
      if (node[k]) collectNodeCommands(node[k], out);
    }
    if (Array.isArray(node.items)) node.items.forEach((t) => collectNodeCommands(t?.content, out));
    if (Array.isArray(node.steps)) node.steps.forEach((s) => collectNodeCommands(s?.content, out));
    return out;
  }

  function rowsFor(queryId, filter) {
    let rows = [...(ui.rowsByQuery.get(queryId) || [])];
    if (filter && filter.field) {
      rows = rows.filter((r) => evalOp(r[filter.field], filter.op || 'eq', filter.value));
    }
    return rows;
  }

  function queryProblem(queryId) {
    if (!queryId || !findCapQuery(queryId) || ui.rowsByQuery.has(queryId)) return null;
    return ui.queryProblems.get(queryId) || 'error';
  }

  function queryProblemText(problem) {
    if (problem === 'input') return isEn ? 'Enter the query conditions to see records.' : '请填写查询条件后查看记录。';
    if (problem === 'loading') return isEn ? 'Loading records…' : '正在查询记录…';
    return isEn ? 'Could not load records. Please try again.' : '无法读取记录，请重试。';
  }

  // Fold only a count strip proven to repeat an adjacent workflow's same query and states.
  // Its original nodes and overrides remain available inside the disclosure.
  function duplicatesWorkflow(group, workflow) {
    if (!group || !['grid', 'stack'].includes(group.type) || workflow?.type !== 'workflow' || !workflow.query || !workflow.field) return false;
    const metrics = group.children || [];
    if (metrics.length < 2 || !metrics.every(m => m?.type === 'metric' && m.query === workflow.query && m.aggregate === 'count')) return false;
    const states = new Set((workflow.states || []).map(s => s.id));
    const matching = metrics.filter(m => m.filter && m.filter.field === workflow.field && (m.filter.op || 'eq') === 'eq' && states.has(m.filter.value));
    return matching.length >= 2 && metrics.every(m => !m.filter || matching.includes(m));
  }

  function viewHasAccessibleOps(view) {
    const qIds = new Set();
    const cIds = new Set();
    function walk(n) {
      if (!n) return;
      if (typeof n === 'string') { cIds.add(n); return; }
      if (typeof n !== 'object') return;
      if (n.query) qIds.add(n.query);
      if (n.command) cIds.add(n.command);
      for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(n[k])) n[k].forEach(walk);
      for (const k of ['content', 'item']) if (n[k]) walk(n[k]);
      if (Array.isArray(n.items)) n.items.forEach((t) => walk(t?.content));
      if (Array.isArray(n.steps)) n.steps.forEach((s) => walk(s?.content));
    }
    walk(view.root);
    if (!qIds.size && !cIds.size) return true;
    for (const q of qIds) if (findCapQuery(q)) return true;
    for (const c of cIds) if (findCapCommand(c)) return true;
    return false;
  }

  function visibleViews() {
    const candidates = (presentation.views || []).flatMap((view) => {
      if (!roleVisible(view.roles) || !roleVisible(view.visibleTo)) return [];
      const root = visibleNode(view.root);
      return view.root && !root ? [] : [{ ...view, root }];
    });
    const list = candidates.filter((v) => viewHasAccessibleOps(v));
    return list.length ? list : candidates;
  }

  function coerceInputValues(cmdDef, rawValues) {
    const out = {};
    for (const f of cmdDef?.input || []) {
      const raw = rawValues[f.id];
      if (raw === undefined || raw === '') {
        if (f.default !== undefined) out[f.id] = f.default;
        else if (!f.required) out[f.id] = null;
        else if (f.type === 'text') out[f.id] = '';
        else if (f.type === 'boolean') out[f.id] = false;
        continue;
      }
      if (f.type === 'integer' || String(f.type).startsWith('ref(')) {
        const num = Number(raw);
        out[f.id] = Number.isSafeInteger(num) ? num : raw;
      } else if (f.type === 'boolean') {
        out[f.id] = typeof raw === 'string' ? (raw === 'true' ? true : raw === 'false' ? false : raw) : Boolean(raw);
      } else if (f.type === 'time' && typeof raw === 'string' && !raw.endsWith('Z')) {
        const dt = new Date(raw);
        out[f.id] = Number.isFinite(dt.getTime()) ? dt.toISOString() : raw;
      } else {
        out[f.id] = raw;
      }
    }
    return out;
  }

  function resetQueryFilters(queryId) {
    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'table' && node.query === queryId) {
        ui.tableSearch.delete(node.id);
        ui.tableFilter.delete(node.id);
      }
      for (const slot of ['children', 'headerActions', 'rowActions']) if (Array.isArray(node[slot])) node[slot].forEach(walk);
      for (const slot of ['content', 'item']) if (node[slot]) walk(node[slot]);
      for (const slot of ['items', 'steps']) if (Array.isArray(node[slot])) node[slot].forEach(entry => walk(entry?.content));
    }
    for (const view of presentation.views || []) walk(view.root);
  }

  function runQuery(query, values) {
    if (!findCapQuery(query.id)) return;
    resetQueryFilters(query.id);
    invalidateQuery(query.id);
    const generation = queryGenerations.get(query.id);
    ui.queryBusy.add(query.id);
    ui.queryInputs.set(query.id, coerceInputValues(query, values));
    ui.clearedQueries.delete(query.id);
    ui.rowsByQuery.delete(query.id);
    ui.queryProblems.set(query.id, 'loading');
    render();
    (async () => {
      try {
        const result = await window.aisep.query(query.id, ui.queryInputs.get(query.id));
        if (generation !== queryGenerations.get(query.id) || !findCapQuery(query.id)) return;
        if (result?.status !== 'ok' || !Array.isArray(result.rows)) throw new Error('Query failed');
        ui.rowsByQuery.set(query.id, result.rows);
        ui.queryProblems.delete(query.id);
        if (ui.overlay?.row && ui.overlay.query === query.id) {
          const row = result.rows.find(item => item._id === ui.overlay.row?._id);
          if (row && ui.overlay.kind === 'detail') ui.overlay = { ...ui.overlay, row };
          else if (!row) ui.overlay = null;
        }
      } catch {
        if (generation !== queryGenerations.get(query.id) || !findCapQuery(query.id)) return;
        ui.rowsByQuery.delete(query.id);
        ui.queryProblems.set(query.id, 'error');
      } finally {
        if (generation === queryGenerations.get(query.id)) {
          ui.queryBusy.delete(query.id);
          if (pointerDownInMount) deferredFocusRender = true;
          else renderPreservingFocus();
        }
      }
    })();
  }

  function clearQuery(query, formKey) {
    // Invalidate this query without canceling unrelated reads in flight.
    invalidateQuery(query.id);
    ui.queryBusy.delete(query.id);
    resetQueryFilters(query.id);
    ui.queryInputs.delete(query.id);
    ui.clearedQueries.add(query.id);
    ui.formState.set(formKey, {});
    ui.dirtyForms.delete(formKey);
    ui.rowsByQuery.delete(query.id);
    ui.queryProblems.set(query.id, 'input');
    render();
  }

  async function refreshAll({ preserveFocus = false } = {}) {
    if (!window.aisep) return;
    const sequence = ++refreshSequence;
    ui.refreshing = true;
    let caps;
    try {
      caps = await window.aisep.caps();
      if (!caps || !Array.isArray(caps.commands) || !Array.isArray(caps.queries)) throw new Error('Invalid capabilities');
    }
    catch (error) {
      if (sequence !== refreshSequence) return;
      ui.refreshing = false;
      capsUnavailable = true;
      // Without a current capability projection, do not keep showing cached data
      // or offer stale permissions. Keep draft state for a later successful read.
      ui.caps = { commands: [], queries: [] };
      ui.rowsByQuery = new Map();
      ui.queryProblems = new Map();
      if (ui.overlay?.row) ui.overlay = null;
      throw error;
    }
    if (sequence !== refreshSequence) return;
    const nextCaps = caps || { commands: [], queries: [] };
    const previousCaps = ui.caps;
    const previousRows = ui.rowsByQuery;
    const roleKey = value => JSON.stringify(Array.isArray(value?.roles) ? [...value.roles].sort() : null);
    const rolesChanged = capsLoaded && lastRoleKey !== roleKey(nextCaps);
    ui.caps = nextCaps;
    capsUnavailable = false;
    if (JSON.stringify(previousCaps) !== JSON.stringify(nextCaps)) {
      for (const id of ui.queryBusy) invalidateQuery(id);
      ui.queryBusy.clear();
    }
    lastRoleKey = roleKey(nextCaps);
    capsLoaded = true;
    if (rolesChanged) {
      // Do not retain an old role's overlay or draft if the host changes identity in place.
      ui.overlay = null;
      ui.rejectedOverlay = null;
      ui.fieldErrors = null;
      ui.formState.clear();
      ui.dirtyForms.clear();
      ui.rawMinuteFields.clear();
      ui.unconfirmedForms.clear();
      ui.unconfirmedActions.clear();
      ui.queryBusy.clear();
      for (const id of queryGenerations.keys()) invalidateQuery(id);
      ui.queryInputs.clear();
      ui.clearedQueries.clear();
      ui.rowsByQuery = new Map();
      ui.queryProblems = new Map();
      render();
    }
    const permittedQueries = new Set((ui.caps.queries || []).map(query => query.id));
    for (const id of ui.queryInputs.keys()) {
      if (!permittedQueries.has(id)) {
        invalidateQuery(id);
        ui.queryInputs.delete(id);
        ui.queryBusy.delete(id);
        ui.clearedQueries.delete(id);
        ui.formState.delete(`query:${id}`);
        ui.dirtyForms.delete(`query:${id}`);
      }
    }
    const nextRows = new Map();
    const problems = new Map();
    const observedGenerations = new Map((ui.caps.queries || []).map(q => [q.id, queryGenerations.get(q.id) || 0]));
    const runnable = (ui.caps.queries || []).filter((q) => {
      const specQ = findContractQuery(q.id);
      const reqInputs = (specQ?.input || []).filter((f) => f.required && f.default === undefined);
      const needsInput = !ui.queryInputs.has(q.id) && (reqInputs.length > 0 || ui.clearedQueries.has(q.id));
      if (needsInput) problems.set(q.id, 'input');
      return !needsInput;
    });
    const refreshRequests = new Map(runnable.map(q => {
      invalidateQuery(q.id);
      return [q.id, queryGenerations.get(q.id)];
    }));
    await Promise.all(runnable.map(async (q) => {
      try {
        const res = await window.aisep.query(q.id, ui.queryInputs.get(q.id) || {});
        if (refreshRequests.get(q.id) !== queryGenerations.get(q.id)) return;
        if (res?.status === 'ok' && Array.isArray(res.rows)) nextRows.set(q.id, res.rows);
        else problems.set(q.id, 'error');
      } catch {
        if (refreshRequests.get(q.id) !== queryGenerations.get(q.id)) return;
        problems.set(q.id, 'error');
      }
    }));
    if (sequence !== refreshSequence) return;
    for (const q of ui.caps.queries || []) {
      const expected = refreshRequests.get(q.id) ?? observedGenerations.get(q.id);
      if ((queryGenerations.get(q.id) || 0) === expected) continue;
      nextRows.delete(q.id);
      problems.delete(q.id);
      if (ui.rowsByQuery.has(q.id)) nextRows.set(q.id, ui.rowsByQuery.get(q.id));
      else if (ui.queryProblems.has(q.id)) problems.set(q.id, ui.queryProblems.get(q.id));
    }
    // A read that removes or changes visible data, revokes capabilities, or
    // fails must update the screen immediately. An additive/no-op focus read
    // can wait until the current pointer activation has completed.
    const retained = [...previousRows].every(([id, rows]) => {
      const next = nextRows.get(id);
      if (!next) return false;
      const counts = new Map();
      for (const row of next) {
        const key = JSON.stringify(row);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return rows.every(row => {
        const key = JSON.stringify(row), count = counts.get(key) || 0;
        if (!count) return false;
        counts.set(key, count - 1);
        return true;
      });
    });
    const deferRender = preserveFocus && pointerDownInMount && !rolesChanged && retained &&
      ![...problems.values()].includes('error') && JSON.stringify(previousCaps) === JSON.stringify(nextCaps);
    ui.rowsByQuery = nextRows;
    ui.queryProblems = problems;
    if (ui.overlay?.row && ui.overlay.query) {
      const row = nextRows.get(ui.overlay.query)?.find(item => item._id === ui.overlay.row?._id);
      if (row && ui.overlay.kind === 'detail') ui.overlay = { ...ui.overlay, row };
      else if (row) { /* Keep the editable draft and its original form key. */ }
      else ui.overlay = null;
    }
    ui.refreshing = false;
    const views = visibleViews();
    if (!views.some((v) => v.id === ui.viewId)) ui.viewId = views[0]?.id || '';
    if (deferRender) deferredFocusRender = true;
    else if (preserveFocus && !rolesChanged) renderPreservingFocus();
    else render();
    return { complete: ![...problems.values()].includes('error'), rolesChanged };
  }

  // Only identify a blank field when its condition is required for the entire
  // guard. An OR, negation or unrecognized expression is deliberately opaque.
  function blankGuardFields(guard) {
    const fields = new Map();
    function inputName(expr) {
      return Array.isArray(expr) && expr.length === 2 && expr[0] === 'input' && typeof expr[1] === 'string' ? expr[1] : null;
    }
    function textExpr(expr) {
      const trimmed = Array.isArray(expr) && expr.length === 2 && expr[0] === 'trim';
      const name = inputName(trimmed ? expr[1] : expr);
      return name ? { name, trimmed } : null;
    }
    function lengthExpr(expr) {
      return Array.isArray(expr) && expr.length === 2 && expr[0] === 'len' ? textExpr(expr[1]) : null;
    }
    function visit(expr) {
      if (!Array.isArray(expr)) return;
      if (expr[0] === 'and') { expr.slice(1).forEach(visit); return; }
      if (expr.length !== 3) return;
      const [op, a, b] = expr;
      let match = null;
      if ((op === 'gt' && b === 0) || (op === 'gte' && b === 1)) match = lengthExpr(a);
      else if ((op === 'lt' && a === 0) || (op === 'lte' && a === 1)) match = lengthExpr(b);
      else if ((op === 'ne' || op === 'neq') && b === '') match = textExpr(a);
      else if ((op === 'ne' || op === 'neq') && a === '') match = textExpr(b);
      if (match) fields.set(match.name, Boolean(fields.get(match.name) || match.trimmed));
    }
    visit(guard);
    return fields;
  }

  // Only surface a comparison that depends entirely on currently visible
  // form inputs and literals. Aggregates, hidden inputs and OR/NOT branches
  // cannot establish a specific cause from the data available here.
  function failedInputComparisons(guard, payload, visibleFields) {
    const output = [];
    function operand(expr) {
      if (typeof expr === 'number' && Number.isSafeInteger(expr)) return { value: expr };
      if (Array.isArray(expr) && expr.length === 2 && expr[0] === 'input' && visibleFields.has(expr[1]) &&
          Number.isSafeInteger(payload[expr[1]])) return { name: expr[1], value: payload[expr[1]] };
      return null;
    }
    function visit(expr) {
      if (!Array.isArray(expr)) return;
      if (expr[0] === 'and') { expr.slice(1).forEach(visit); return; }
      if (expr.length !== 3 || !['lt', 'lte', 'gt', 'gte'].includes(expr[0])) return;
      const a = operand(expr[1]), b = operand(expr[2]);
      if (!a || !b || (!a.name && !b.name) || evalOp(a.value, expr[0], b.value)) return;
      output.push({ op: expr[0], left: a, right: b });
    }
    visit(guard);
    return output;
  }

  function comparisonHelp(cmdDef, form, payload, visibleFields) {
    if (!form || !visibleFields) return '';
    const signs = { lt: '<', lte: '≤', gt: '>', gte: '≥' };
    function description(part) {
      if (!part.name) return String(part.value);
      const field = (form.fields || []).find(item => item.name === part.name);
      const text = field?.widget === 'minute-of-day' ? minuteOfDayText(part.value) ?? String(part.value) : String(part.value);
      return `${field?.label || resolveInputLabel(cmdDef, part.name)} (${text})`;
    }
    const items = failedInputComparisons(cmdDef?.guard, payload, visibleFields);
    if (!items.length) return '';
    const conditions = items.map(({ left, op, right }) => `${description(left)} ${signs[op]} ${description(right)}`).join('；');
    return isEn ? ` Check the visible input condition: ${conditions}.` : ` 请检查可见输入条件：${conditions}。`;
  }

  // A positive existential witness in an authorized query is sufficient to
  // disprove a required NOT EXISTS clause, even if the query is incomplete.
  // Refuse ambiguous query filters, hidden fields, outer rows and expressions
  // outside this deliberately small, exact subset.
  function visibleConflictHelp(cmdDef, form, payload, visibleFields) {
    if (!form || !visibleFields || ui.refreshing) return '';
    const tableFields = new Map();
    function scan(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'table' && node.query) {
        const query = findContractQuery(node.query);
        const filtered = (ui.tableSearch.get(node.id) || '').trim() || (ui.tableFilter.get(node.id) && ui.tableFilter.get(node.id) !== '__all__');
        if (query && findCapQuery(query.id) && ui.rowsByQuery.has(query.id) && !node.filter && !filtered && query.where === true &&
            !(query.input || []).some(field => field.required && field.default === undefined)) {
          const table = [...mount.querySelectorAll('[data-dsl-target]')].find(element => element.dataset.dslTarget === node.id);
          if (table) tableFields.set(query.id, table);
        }
      }
      // Only descend into layout nodes that render all children at once.
      // Tabs, steppers, disclosures and modal contents may be hidden.
      if (['stack', 'grid', 'card'].includes(node.type) && Array.isArray(node.children)) node.children.forEach(scan);
    }
    const view = visibleViews().find(item => item.id === ui.viewId) || visibleViews()[0];
    scan(view?.root);
    const missing = Symbol('missing');
    function evaluate(expr, row, fields, entity) {
      if (expr === null || typeof expr === 'boolean' || typeof expr === 'string' || Number.isSafeInteger(expr)) return expr;
      if (!Array.isArray(expr)) return missing;
      const [op, ...args] = expr;
      if (op === 'input' && args.length === 1) return visibleFields.has(args[0]) && Object.hasOwn(payload, args[0]) &&
        (cmdDef.input || []).find(field => field.id === args[0])?.type !== 'time' ? payload[args[0]] : missing;
      if (op === 'row' && args.length === 1) return fields.has(args[0]) && Object.hasOwn(row, args[0]) &&
        !(entity.fields || []).some(field => field.id === args[0] && field.type === 'time') && args[0] !== '_createdAt' ? row[args[0]] : missing;
      if (op === 'and' && args.length) {
        const values = args.map(arg => evaluate(arg, row, fields, entity));
        return values.every(value => typeof value === 'boolean') ? values.every(Boolean) : missing;
      }
      if (args.length !== 2) return missing;
      const a = evaluate(args[0], row, fields, entity), b = evaluate(args[1], row, fields, entity);
      if (a === missing || b === missing || a == null || b == null) return missing;
      if (['add', 'sub'].includes(op) && Number.isSafeInteger(a) && Number.isSafeInteger(b)) {
        const value = op === 'add' ? a + b : a - b;
        return Number.isSafeInteger(value) ? value : missing;
      }
      if (['eq', 'ne'].includes(op) && typeof a === typeof b) return op === 'eq' ? a === b : a !== b;
      if (['lt', 'lte', 'gt', 'gte'].includes(op) && Number.isSafeInteger(a) && Number.isSafeInteger(b)) return evalOp(a, op, b);
      return missing;
    }
    const witnesses = [];
    function visibleRowSummary(table, rendered, entity) {
      const headers = [...table.querySelectorAll('thead th')].map(th => th.textContent?.trim() || '');
      const seen = new Set(), parts = [];
      for (const el of rendered.querySelectorAll('[data-aisep-field]')) {
        const field = el.dataset.aisepField;
        if (!field || field === '_id' || field.startsWith('_') || seen.has(field) || !isVisibleFormInput(el)) continue;
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text === '-' || text === '—' || text.length > 36) continue;
        seen.add(field);
        const td = el.closest('td');
        const colIdx = td ? [...td.parentElement.children].indexOf(td) : -1;
        const header = colIdx >= 0 ? headers[colIdx] : '';
        const name = header || labelFor('fields', `${entity.id}.${field}`, '');
        parts.push(name ? `${name}${isEn ? ': ' : '：'}${text}` : text);
        if (parts.length >= 3) break;
      }
      return parts.join(isEn ? '; ' : '；');
    }
    function visit(expr) {
      if (!Array.isArray(expr)) return;
      if (expr[0] === 'and') { expr.slice(1).forEach(visit); return; }
      if (expr.length !== 2 || expr[0] !== 'not') return;
      const exists = expr[1];
      if (!Array.isArray(exists) || exists.length !== 3 || exists[0] !== 'exists') return;
      for (const query of contract.queries || []) {
        const table = tableFields.get(query.id);
        const entity = (contract.entities || []).find(item => item.id === query.entity);
        if (!table || !entity || query.entity !== exists[1]) continue;
        let matchedRowEl = null;
        const row = ui.rowsByQuery.get(query.id).find(item => {
          if (!Number.isSafeInteger(item?._id)) return false;
          const rendered = [...table.querySelectorAll('tr[data-aisep-id]')].find(element => Number(element.dataset.aisepId) === item._id);
          if (!rendered || !isVisibleFormInput(rendered)) return false;
          const fields = new Set([...rendered.querySelectorAll('[data-aisep-field]')]
            .filter(isVisibleFormInput).map(element => element.dataset.aisepField));
          const ok = fields.has('_id') && evaluate(exists[2], item, fields, entity) === true;
          if (ok) matchedRowEl = rendered;
          return ok;
        });
        if (row) {
          witnesses.push({ id: row._id, summary: matchedRowEl ? visibleRowSummary(table, matchedRowEl, entity) : '' });
          return;
        }
      }
    }
    visit(cmdDef?.guard);
    if (!witnesses.length) return '';
    const hit = witnesses[0];
    return isEn
      ? ` The current inputs conflict with visible record #${hit.id}${hit.summary ? ` (${hit.summary})` : ''} under a required rule. ${ui.overlay ? 'Close this panel to review it; your input is kept.' : 'Review it and adjust the relevant inputs.'}`
      : ` 当前输入按已采用规则与可见记录 #${hit.id} 冲突${hit.summary ? `（${hit.summary}）` : ''}。${ui.overlay ? '可关闭窗口核对该记录后继续调整，输入已保留。' : '请核对该记录并调整相关输入。'}`;
  }

  function isVisibleFormInput(input) {
    if (!input || !input.getClientRects().length) return false;
    for (let el = input; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return true;
  }

  function recoveryBanner(recovery) {
    const label = recovery.label;
    if (recovery.kind === 'saved') return {
      tone: 'warn', retry: true,
      text: isEn
        ? `${label} was submitted, but some data could not be read. Do not submit it again; check the records.`
        : `已提交「${label}」，但部分数据暂未读取。请勿重复提交，先核对记录。`,
    };
    if (recovery.kind === 'unknown') return {
      tone: 'warn', retry: true,
      text: isEn
        ? 'The submission result is unconfirmed. Your input is kept; read and check the records before submitting again.'
        : '提交结果未确认，输入已保留。请重新读取并核对记录，避免重复提交。',
    };
    return { tone: 'warn', retry: true, text: isEn
      ? 'Could not read the latest data. Your input is kept; try reading again.'
      : '暂时无法读取最新数据，输入已保留，请重新读取。' };
  }

  async function retryRead() {
    if (ui.busy || !ui.recovery) return;
    const recovery = ui.recovery;
    ui.busy = true;
    render();
    let completed = false;
    try { completed = (await refreshAll({ preserveFocus: true }))?.complete === true; } catch { /* retain recovery */ }
    if (ui.recovery === recovery) {
      if (!completed) setBanner(recoveryBanner(recovery));
      else if (recovery.kind === 'unknown' || ui.unconfirmedForms.size || ui.unconfirmedActions.size) {
        for (const state of ui.unconfirmedForms.values()) state.checked = true;
        for (const state of ui.unconfirmedActions.values()) state.checked = true;
        ui.recovery = { kind: 'unknown', label: recovery.label };
        setBanner({ tone: 'warn', retry: true, text: isEn
          ? 'Available records were read. The submission result is still unconfirmed; check the records before submitting again.'
          : '已重新读取可用记录。提交结果仍未确认，请对照记录确认，避免重复提交。' });
      } else {
        ui.recovery = null;
        setBanner({ tone: 'ok', text: isEn ? 'Available data was read again.' : '已重新读取当前可用数据。' });
      }
    }
    ui.busy = false;
    render();
  }

  function readRetryButton() {
    return ui.banner?.retry && el('button', {
      type: 'button', class: 'dsl-btn v-secondary sz-sm dsl-read-retry', disabled: ui.busy, onClick: retryRead,
    }, isEn ? 'Read again' : '重新读取');
  }

  function readProblem(problem, text) {
    return el('div', { class: 'dsl-query-problem', role: 'status' }, [
      el('span', {}, text),
      problem === 'error' && !ui.banner?.retry && el('button', { type: 'button', class: 'dsl-btn v-secondary sz-sm dsl-read-retry', disabled: ui.busy,
        onClick: () => { ui.recovery ||= { kind: 'read' }; retryRead(); } }, isEn ? 'Read again' : '重新读取'),
    ]);
  }

  function dismissBanner() {
    setBanner(null);
    if (capsUnavailable && !ui.unconfirmedForms.size) {
      ui.recovery ||= { kind: 'read' };
    }
    render();
  }

  function commandKey(id, payload) { return JSON.stringify([id, payload]); }

  function unconfirmedActionNotice() {
    if (!ui.unconfirmedActions.size) return null;
    return el('div', { class: `dsl-pending-operations${ui.banner && !ui.overlay ? ' has-toast' : ''}`, role: 'status' }, [...ui.unconfirmedActions].map(([key, state]) =>
      el('div', {}, [
        el('span', {}, isEn
          ? `${state.label}: submission result unconfirmed. Read and check the records before repeating this action.`
          : `「${state.label}」提交结果未确认，请先读取并核对记录，避免重复操作。`),
        el('button', { type: 'button', class: 'dsl-btn v-secondary sz-sm dsl-read-retry', disabled: ui.busy,
          onClick: () => { ui.recovery = { kind: 'unknown', label: state.label }; retryRead(); } }, isEn ? 'Read again' : '重新读取'),
        el('button', { type: 'button', class: 'dsl-btn v-secondary sz-sm dsl-read-retry', disabled: ui.busy || !state.checked,
          onClick: () => { ui.unconfirmedActions.delete(key); render(); } }, isEn ? 'I checked, continue' : '我已核对，继续操作'),
      ])));
  }

  async function runCommand(cmdId, rawInput, { clearFormKey = null, closeOverlay = false, sourceForm = null, visibleFields = null } = {}) {
    if (ui.busy || !window.aisep || (clearFormKey && ui.unconfirmedForms.has(clearFormKey))) return;
    const cmdDef = findContractCommand(cmdId);
    const payload = coerceInputValues(cmdDef, rawInput || {});
    const operationKey = commandKey(cmdId, payload);
    if (ui.unconfirmedActions.has(operationKey)) return;
    const submittedDraft = clearFormKey ? JSON.stringify(ui.formState.get(clearFormKey) || {}) : null;
    ui.fieldErrors = null;
    ui.busy = true;
    render();
    const cmdLabel = sourceForm?.submitLabel || labelFor('commands', cmdId, cmdId);
    let res;
    try {
      res = await window.aisep.command(cmdId, payload);
      if (res?.status !== 'ok') throw Object.assign(new Error('Unconfirmed response'), { code: res?.code || 'UNCONFIRMED' });
    } catch (err) {
      const rejected = new Set(['ROLE', 'GUARD', 'INVARIANT', 'ENSURES', 'TARGET', 'TYPE', 'MODIFIES', 'IDEMPOTENCY',
        'UNKNOWN', 'UI_NOT_READY', 'PICKING', 'UI_INTERACTION_REQUIRED', 'SESSION_REQUIRED', 'INVALID_ID']);
      if (!rejected.has(err?.code)) {
        if (clearFormKey) ui.unconfirmedForms.set(clearFormKey, { checked: false });
        else ui.unconfirmedActions.set(operationKey, { checked: false, label: cmdLabel });
        ui.recovery = { kind: 'unknown', label: cmdLabel };
        setBanner(recoveryBanner(ui.recovery));
        ui.busy = false;
        render();
        return;
      }
      if (sourceForm && ui.overlay?.node === sourceForm) ui.rejectedOverlay = sourceForm;
      const currentDraftMatches = () => !clearFormKey || JSON.stringify(coerceInputValues(cmdDef, ui.formState.get(clearFormKey) || {})) === JSON.stringify(payload);
      if (err?.code === 'GUARD' && clearFormKey && visibleFields && currentDraftMatches()) {
        const names = new Set();
        for (const [name, trimmed] of blankGuardFields(cmdDef?.guard)) {
          const value = payload[name];
          if (!visibleFields.has(name) || typeof value !== 'string') continue;
          const blank = trimmed ? value.replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu, '') === '' : value === '';
          if (blank) names.add(name);
        }
        if (names.size) ui.fieldErrors = { formKey: clearFormKey, names };
      }
      let refreshed;
      try { refreshed = await refreshAll(); } catch {}
      const help = err?.code === 'GUARD' && sourceForm && visibleFields && currentDraftMatches() && !refreshed?.rolesChanged
        ? comparisonHelp(cmdDef, sourceForm, payload, visibleFields) + (refreshed?.complete ? visibleConflictHelp(cmdDef, sourceForm, payload, visibleFields) : '') : '';
      setBanner({ tone: 'danger', text: formatError(err) + help });
      ui.busy = false;
      render();
      return;
    }
    // A successful command and a subsequent read are separate outcomes.
    try {
      if (clearFormKey && JSON.stringify(ui.formState.get(clearFormKey) || {}) === submittedDraft) {
        ui.formState.delete(clearFormKey);
        ui.dirtyForms.delete(clearFormKey);
        for (const key of ui.rawMinuteFields) if (key.startsWith(`${clearFormKey}:`)) ui.rawMinuteFields.delete(key);
      }
      ui.rejectedOverlay = null;
      if (closeOverlay) ui.overlay = null;
      const refreshed = await refreshAll();
      if (!refreshed?.complete) throw new Error('Read incomplete');
      setBanner({ tone: 'ok', text: isEn
        ? `${cmdLabel} submitted${res?.id ? ` (#${res.id})` : ''}.`
        : `已提交「${cmdLabel}」${res?.id ? `（#${res.id}）` : ''}。` });
    } catch {
      ui.recovery = { kind: 'saved', label: cmdLabel };
      setBanner(recoveryBanner(ui.recovery));
    } finally {
      ui.busy = false;
      render();
    }
  }

  function parseRefEntity(typeStr) {
    const m = /^ref\(([a-zA-Z0-9_]+)\)$/u.exec(String(typeStr || '').trim());
    return m ? m[1] : null;
  }

  function rowsForEntity(entityId) {
    if (!entityId) return [];
    const byId = new Map();
    for (const qDef of contract.queries || []) {
      if (qDef.entity !== entityId) continue;
      for (const r of ui.rowsByQuery.get(qDef.id) || []) {
        if (Number.isSafeInteger(r?._id)) {
          byId.set(r._id, { ...(byId.get(r._id) || {}), ...r });
        }
      }
    }
    return [...byId.values()].sort((a, b) => a._id - b._id);
  }

  function queryForRow(row) {
    if (!row) return null;
    for (const [query, rows] of ui.rowsByQuery) if (rows.includes(row)) return query;
    return null;
  }

  function resolveInputLabel(cmdDef, fieldId) {
    const fromInput = labelFor('inputs', `${cmdDef?.id}.${fieldId}`, '');
    if (fromInput) return fromInput;
    if (cmdDef?.entity) {
      const fromEntity = labelFor('fields', `${cmdDef.entity}.${fieldId}`, '');
      if (fromEntity) return fromEntity;
    }
    if (cmdDef?.target?.entity) {
      const fromTarget = labelFor('fields', `${cmdDef.target.entity}.${fieldId}`, '');
      if (fromTarget) return fromTarget;
    }
    for (const eff of cmdDef?.effects || []) {
      if (eff?.entity) {
        const fromEff = labelFor('fields', `${eff.entity}.${fieldId}`, '');
        if (fromEff) return fromEff;
      }
    }
    const mappedLabels = new Set();
    for (const effect of cmdDef?.effects || []) {
      for (const [field, expr] of Object.entries(effect?.set || {})) {
        if (!Array.isArray(expr) || expr.length !== 2 || expr[0] !== 'input' || expr[1] !== fieldId) continue;
        const direct = labelFor('fields', `${effect.entity}.${field}`, '');
        if (direct) mappedLabels.add(direct);
        function scan(n) {
          if (!n || typeof n !== 'object') return;
          if (n.type === 'table' && findContractQuery(n.query)?.entity === effect.entity) {
            for (const col of n.columns || []) if (col.field === field && col.label) mappedLabels.add(col.label);
          }
          for (const key of ['children', 'items', 'steps']) if (Array.isArray(n[key])) n[key].forEach(c => scan(c?.content || c));
          if (n.content) scan(n.content);
          if (n.item) scan(n.item);
        }
        for (const view of presentation.views || []) scan(view.root);
      }
    }
    if (mappedLabels.size === 1) return [...mappedLabels][0];
    for (const ent of contract.entities || []) {
      const fromEnt = labelFor('fields', `${ent.id}.${fieldId}`, '');
      if (fromEnt) return fromEnt;
    }
    return labelFor('fields', fieldId, fieldId);
  }

  function resolveEnumLabel(value, { entityId = null, cmdId = null, fieldId = null } = {}) {
    const val = String(value);
    if (entityId && fieldId) {
      const exact = labelFor('values', `${entityId}.${fieldId}.${val}`, '');
      if (exact) return exact;
    }
    if (cmdId && fieldId) {
      const fromCmd = labelFor('values', `${cmdId}.${fieldId}.${val}`, '');
      if (fromCmd) return fromCmd;
    }
    if (fieldId) {
      for (const ent of contract.entities || []) {
        const hit = labelFor('values', `${ent.id}.${fieldId}.${val}`, '');
        if (hit) return hit;
      }
    }
    return labelFor('values', val, val);
  }

  function summarizeEntityRow(entityId, row, depth = 1, visited = new Set()) {
    if (!row || typeof row !== 'object') return '';
    const visitKey = `${entityId || ''}:${row._id ?? ''}`;
    if (visited.has(visitKey)) return row._id !== undefined ? `#${row._id}` : '';
    const nextVisited = new Set(visited);
    nextVisited.add(visitKey);

    const ent = (contract.entities || []).find((e) => e.id === entityId);
    const orderedKeys = ent?.fields?.length
      ? ent.fields.map((f) => f.id)
      : Object.keys(row).filter((k) => !k.startsWith('_'));
    const maxParts = depth >= 2 ? 1 : 2;
    const keysToScan = depth >= 2
      ? [
          ...orderedKeys.filter((k) => !parseRefEntity(ent?.fields?.find((f) => f.id === k)?.type)),
          ...orderedKeys.filter((k) => Boolean(parseRefEntity(ent?.fields?.find((f) => f.id === k)?.type))),
        ]
      : orderedKeys;

    const parts = [];
    let refCount = 0;
    let scalarCount = 0;
    for (const k of keysToScan) {
      const v = row[k];
      if (v === null || v === undefined || v === '') continue;
      const fSpec = ent?.fields?.find((f) => f.id === k);
      const nestedRefEntity = parseRefEntity(fSpec?.type);
      let text = '';
      if (nestedRefEntity) {
        if (depth < 2 && Number.isSafeInteger(Number(v))) {
          const parentRow = rowsForEntity(nestedRefEntity).find((r) => r._id === Number(v));
          const parentKey = `${nestedRefEntity}:${Number(v)}`;
          if (parentRow && !nextVisited.has(parentKey)) {
            text = summarizeEntityRow(nestedRefEntity, parentRow, depth + 1, nextVisited);
          } else {
            text = `#${v}`;
          }
        } else {
          text = `#${v}`;
        }
        refCount += 1;
      } else {
        if (fSpec?.type === 'text' && String(v).length > 48 && parts.length > 0) continue;
        text = fSpec?.type === 'enum'
          ? resolveEnumLabel(v, { entityId, fieldId: k })
          : String(v);
        scalarCount += 1;
      }
      if (!text) continue;
      parts.push(text.length > 36 ? `${text.slice(0, 34)}…` : text);
      const targetLimit = depth < 2 && refCount > 0 && scalarCount === 0 ? 3 : maxParts;
      if (parts.length >= targetLimit && (depth >= 2 || scalarCount > 0 || parts.length >= 3)) break;
    }
    return parts.length ? parts.join(' · ') : `#${row._id}`;
  }

  // P explicitly opts in to minutes since the start of a day. Values outside
  // that display range stay numeric instead of being wrapped or discarded.
  function minuteOfDayText(value) {
    if (value === '' || value === null || value === undefined || !/^-?\d+$/u.test(String(value))) return null;
    const minutes = Number(value);
    if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 1440) return null;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }

  function formatCellValue(entityId, fieldName, value, kind) {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'boolean') return value ? (isEn ? 'Yes' : '是') : (isEn ? 'No' : '否');
    const entity = (contract.entities || []).find((e) => e.id === entityId);
    const fieldSpec = entity?.fields?.find((f) => f.id === fieldName);
    if (kind === 'minute-of-day' && fieldSpec?.type === 'integer') return minuteOfDayText(value) ?? String(value);
    if (fieldSpec?.type === 'enum') {
      return resolveEnumLabel(value, { entityId, fieldId: fieldName });
    }
    const refEntity = parseRefEntity(fieldSpec?.type);
    if (refEntity && Number.isSafeInteger(Number(value))) {
      const targetRow = rowsForEntity(refEntity).find((r) => r._id === Number(value));
      if (targetRow) return `#${value} · ${summarizeEntityRow(refEntity, targetRow, 1, new Set())}`;
      return `#${value}`;
    }
    if (fieldSpec?.type === 'time' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(value)) {
      const dt = new Date(value);
      if (Number.isFinite(dt.getTime())) {
        const pad = (n) => String(n).padStart(2, '0');
        return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
      }
    }
    return String(value);
  }

  function renderChartSvg(node, rows) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const titleEl = applyOverrides(
      el('div', { class: 'dsl-chart-title' }, node.title || node.id),
      `${node.id}::title`, `Chart Title · ${node.title || node.id}`, { query: node.query, part: 'title' },
    );
    const kind = node.kind || 'bar';

    if (kind === 'donut') {
      const total = rows.reduce((acc, r) => acc + (Number(r[node.yField]) || 0), 0) || 1;
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 180 180');
      svg.setAttribute('width', '180');
      svg.setAttribute('height', '180');
      const cx = 90, cy = 90, R = 74, rInner = 46;
      let startAngle = -Math.PI / 2;
      const legendItems = [];
      rows.forEach((r, idx) => {
        const val = Number(r[node.yField]) || 0;
        const xKey = String(r[node.xField] ?? idx);
        const angle = (val / total) * Math.PI * 2;
        const endAngle = startAngle + Math.max(0.02, angle);
        const largeArc = angle > Math.PI ? 1 : 0;
        const x1 = cx + R * Math.cos(startAngle), y1 = cy + R * Math.sin(startAngle);
        const x2 = cx + R * Math.cos(endAngle), y2 = cy + R * Math.sin(endAngle);
        const ix2 = cx + rInner * Math.cos(endAngle), iy2 = cy + rInner * Math.sin(endAngle);
        const ix1 = cx + rInner * Math.cos(startAngle), iy1 = cy + rInner * Math.sin(startAngle);
        const d = `M ${x1} ${y1} A ${R} ${R} 0 ${largeArc} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${rInner} ${rInner} 0 ${largeArc} 0 ${ix1} ${iy1} Z`;
        const fill = CHART_PALETTE[idx % CHART_PALETTE.length];
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', d);
        path.setAttribute('fill', fill);
        path.setAttribute('stroke', '#ffffff');
        path.setAttribute('stroke-width', '2');
        applyOverrides(path, `${node.id}::slice.${xKey}`, `Slice · ${xKey} (${val})`, { query: node.query, field: node.yField, filterKey: xKey, part: `slice.${xKey}` });
        svg.appendChild(path);
        startAngle = endAngle;
        legendItems.push(applyOverrides(
          el('div', { class: 'dsl-legend-item' }, [
            el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '7px' } }, [
              el('span', { class: 'dsl-legend-dot', style: { background: fill } }),
              xKey,
            ]),
            el('strong', { class: 'dsl-mono' }, `${val} (${Math.round((val / total) * 100)}%)`),
          ]),
          `${node.id}::legend.${xKey}`, `Legend · ${xKey}`, { query: node.query, field: node.yField, filterKey: xKey, part: `legend.${xKey}` },
        ));
      });
      const centerTxt = document.createElementNS(svgNS, 'text');
      centerTxt.setAttribute('x', String(cx)); centerTxt.setAttribute('y', String(cy + 5));
      centerTxt.setAttribute('text-anchor', 'middle'); centerTxt.setAttribute('font-size', '18');
      centerTxt.setAttribute('font-weight', '700'); centerTxt.setAttribute('fill', '#0f172a');
      centerTxt.textContent = String(rows.reduce((a, r) => a + (Number(r[node.yField]) || 0), 0));
      applyOverrides(centerTxt, `${node.id}::center`, 'Donut Total', { query: node.query, part: 'center' });
      svg.appendChild(centerTxt);
      const wrap = el('div', { class: 'dsl-donut-wrap' }, [
        applyOverrides(el('div', {}, svg), `${node.id}::canvas`, 'Donut Canvas', { query: node.query, part: 'canvas' }),
        el('div', { class: 'dsl-donut-legend' }, legendItems),
      ]);
      return applyOverrides(el('div', { class: 'dsl-chart' }, [titleEl, wrap]), node.id, `Chart · ${node.title || node.id}`);
    }

    const W = 520, H = 190, padL = 42, padR = 16, padT = 16, padB = 30;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const values = rows.map((r) => Number(r[node.yField]) || 0);
    const maxVal = Math.max(1, ...values);
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'dsl-chart-svg');

    const gridGroup = document.createElementNS(svgNS, 'g');
    const yAxisGroup = document.createElementNS(svgNS, 'g');
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH * i) / 3;
      const gl = document.createElementNS(svgNS, 'line');
      gl.setAttribute('x1', String(padL)); gl.setAttribute('x2', String(W - padR));
      gl.setAttribute('y1', String(y)); gl.setAttribute('y2', String(y));
      gl.setAttribute('stroke', '#e2e8f0'); gl.setAttribute('stroke-dasharray', i === 3 ? '' : '3 3');
      gridGroup.appendChild(gl);
      const tick = document.createElementNS(svgNS, 'text');
      tick.setAttribute('x', String(padL - 8)); tick.setAttribute('y', String(y + 4));
      tick.setAttribute('text-anchor', 'end'); tick.setAttribute('font-size', '10.5'); tick.setAttribute('fill', '#64748b');
      tick.textContent = String(Math.round(maxVal * (1 - i / 3)));
      yAxisGroup.appendChild(tick);
    }
    applyOverrides(gridGroup, `${node.id}::grid`, 'Chart Grid', { query: node.query, part: 'grid' });
    applyOverrides(yAxisGroup, `${node.id}::axis.y`, 'Y Axis', { query: node.query, part: 'axis.y' });
    svg.appendChild(gridGroup);
    svg.appendChild(yAxisGroup);

    const xAxisGroup = document.createElementNS(svgNS, 'g');
    const strokeColor = 'var(--accent)';
    if (kind === 'line' && rows.length > 0) {
      const pts = rows.map((r, idx) => {
        const x = padL + (rows.length === 1 ? plotW / 2 : (idx / (rows.length - 1)) * plotW);
        const v = Number(r[node.yField]) || 0;
        const y = padT + plotH - (v / maxVal) * plotH;
        return { x, y, v, label: String(r[node.xField] ?? idx) };
      });
      const poly = document.createElementNS(svgNS, 'polyline');
      poly.setAttribute('fill', 'none'); poly.setAttribute('stroke', strokeColor); poly.setAttribute('stroke-width', '2.6');
      poly.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
      applyOverrides(poly, `${node.id}::line`, 'Series Line', { query: node.query, field: node.yField, part: 'line' });
      svg.appendChild(poly);
      for (const p of pts) {
        const dot = document.createElementNS(svgNS, 'circle');
        dot.setAttribute('cx', String(p.x)); dot.setAttribute('cy', String(p.y)); dot.setAttribute('r', '4.5');
        dot.setAttribute('fill', '#ffffff'); dot.setAttribute('stroke', strokeColor); dot.setAttribute('stroke-width', '2.4');
        applyOverrides(dot, `${node.id}::point.${p.label}`, `Point · ${p.label} (${p.v})`, { query: node.query, field: node.yField, filterKey: p.label, part: `point.${p.label}` });
        svg.appendChild(dot);
        const xl = document.createElementNS(svgNS, 'text');
        xl.setAttribute('x', String(p.x)); xl.setAttribute('y', String(H - 8));
        xl.setAttribute('text-anchor', 'middle'); xl.setAttribute('font-size', '10.5'); xl.setAttribute('fill', '#64748b');
        xl.textContent = p.label;
        xAxisGroup.appendChild(xl);
      }
    } else if (rows.length > 0) {
      const step = plotW / rows.length;
      const barW = Math.min(40, step * 0.56);
      rows.forEach((r, idx) => {
        const v = Number(r[node.yField]) || 0;
        const xKey = String(r[node.xField] ?? idx);
        const h = Math.max(2, (v / maxVal) * plotH);
        const x = padL + idx * step + (step - barW) / 2;
        const y = padT + plotH - h;
        const rect = document.createElementNS(svgNS, 'rect');
        rect.setAttribute('x', String(x)); rect.setAttribute('y', String(y));
        rect.setAttribute('width', String(barW)); rect.setAttribute('height', String(h));
        rect.setAttribute('rx', '4'); rect.setAttribute('fill', strokeColor);
        applyOverrides(rect, `${node.id}::bar.${xKey}`, `Bar · ${xKey} (${v})`, { query: node.query, field: node.yField, filterKey: xKey, part: `bar.${xKey}` });
        svg.appendChild(rect);
        const vl = document.createElementNS(svgNS, 'text');
        vl.setAttribute('x', String(x + barW / 2)); vl.setAttribute('y', String(y - 5));
        vl.setAttribute('text-anchor', 'middle'); vl.setAttribute('font-size', '10.5'); vl.setAttribute('fill', '#334155');
        vl.textContent = String(v);
        applyOverrides(vl, `${node.id}::value.${xKey}`, `Value · ${xKey} (${v})`, { query: node.query, field: node.yField, filterKey: xKey, part: `value.${xKey}` });
        svg.appendChild(vl);
        const xl = document.createElementNS(svgNS, 'text');
        xl.setAttribute('x', String(x + barW / 2)); xl.setAttribute('y', String(H - 8));
        xl.setAttribute('text-anchor', 'middle'); xl.setAttribute('font-size', '10.5'); xl.setAttribute('fill', '#64748b');
        xl.textContent = xKey;
        xAxisGroup.appendChild(xl);
      });
    }
    applyOverrides(xAxisGroup, `${node.id}::axis.x`, 'X Axis', { query: node.query, part: 'axis.x' });
    svg.appendChild(xAxisGroup);

    const canvasEl = applyOverrides(el('div', {}, svg), `${node.id}::canvas`, `Chart Canvas (${kind})`, { query: node.query, part: 'canvas' });
    return applyOverrides(el('div', { class: 'dsl-chart' }, [titleEl, canvasEl]), node.id, `Chart · ${node.title || node.id}`);
  }

  function summarizeRow(row) {
    if (!row || typeof row !== 'object') return '';
    const vals = [];
    for (const [k, v] of Object.entries(row)) {
      if (k.startsWith('_') || v === null || v === undefined || v === '') continue;
      vals.push(String(v));
      if (vals.length >= 2) break;
    }
    return vals.length ? vals.join(' · ') : `#${row._id}`;
  }

  function renderFormControl(node, cmdDef, row, entityCtx = null, canSubmit = true, { query = false } = {}) {
    const formKey = query ? `query:${cmdDef.id}` : `${node.id}:${row?._id ?? 'root'}:r${row?._rev ?? 0}`;
    const targetBy = cmdDef?.target?.by;
    const hideTargetInput = Boolean(row && targetBy);
    if (!ui.formState.has(formKey)) {
      const seeded = { ...(node.presetInput || {}) };
      if (query) {
        for (const f of cmdDef?.input || []) {
          if (f.default !== undefined) {
            seeded[f.id] = f.default;
          } else if (f.type === 'boolean' && f.required) seeded[f.id] = false;
        }
      }
      if (row && typeof row === 'object') {
        for (const f of cmdDef?.input || []) {
          if (f.id === targetBy || Object.hasOwn(seeded, f.id)) continue;
          if (Object.prototype.hasOwnProperty.call(row, f.id) && row[f.id] !== null && row[f.id] !== undefined) {
            seeded[f.id] = row[f.id];
          } else if (entityCtx && parseRefEntity(f.type) === entityCtx && Number.isSafeInteger(row._id)) {
            seeded[f.id] = row._id;
          }
        }
      }
      ui.formState.set(formKey, seeded);
    }
    const draft = ui.formState.get(formKey);
    if (node.presetInput) Object.assign(draft, node.presetInput);
    const cmdInputsById = new Map((cmdDef?.input || []).map((inp) => [inp.id, inp]));
    const rawDefs = (node.fields && node.fields.length)
      ? node.fields.map((f) => ({
          ...f,
          label: (!f.label || f.label === f.name) ? resolveInputLabel(cmdDef, f.name) : f.label,
        }))
      : (cmdDef?.input || []).filter((f) => f.id !== targetBy && !Object.hasOwn(node.presetInput || {}, f.id)).map((f) => ({
          name: f.id,
          label: resolveInputLabel(cmdDef, f.id),
          widget: parseRefEntity(f.type)
            ? 'select'
            : f.type === 'integer'
              ? 'number'
              : f.type === 'boolean'
                ? (query && !f.required ? 'select' : 'checkbox')
                : f.type === 'enum'
                  ? 'select'
                  : f.type === 'time'
                    ? 'datetime-local'
                    : (f.type === 'text' && (!f.maxLength || f.maxLength > 120))
                      ? 'textarea'
                      : 'text',
          required: Boolean(f.required),
          options: query && f.type === 'boolean' && !f.required
            ? [{ value: 'true', label: isEn ? 'Yes' : '是' }, { value: 'false', label: isEn ? 'No' : '否' }]
            : Array.isArray(f.values)
            ? f.values.map((v) => ({
                value: v,
                label: resolveEnumLabel(v, { entityId: cmdDef?.target?.entity || entityCtx, cmdId: cmdDef?.id, fieldId: f.id }),
              }))
            : undefined,
        }));
    const defs = hideTargetInput ? rawDefs.filter((f) => f.name !== targetBy) : rawDefs;

    const submitForm = (targetForm) => {
      if (ui.busy || !canSubmit || (!query && ui.unconfirmedForms.has(formKey))) return;
      const input = { ...draft };
      if (query) { runQuery(cmdDef, input); return; }
      if (node.presetInput) Object.assign(input, node.presetInput);
      if (cmdDef?.target?.by && row?._id !== undefined) input[cmdDef.target.by] = row._id;
      const visibleFields = new Set([...(targetForm?.querySelectorAll('textarea[data-aisep-input], input[data-aisep-input], select[data-aisep-input]') || [])]
        .filter(isVisibleFormInput).map((control) => control.name));
      runCommand(node.command, input, { clearFormKey: formKey, closeOverlay: Boolean(ui.overlay), sourceForm: node, visibleFields });
    };
    const formEl = el('form', {
      class: `dsl-form${query ? ' dsl-query-form' : ''}${node.layout === 'inline' ? ' layout-inline' : ''}`,
      // Query conditions are ephemeral view state. The Studio command-draft
      // agent must not restore them after Clear or carry them across identities.
      ...(query ? { 'data-aisep-query': cmdDef.id, 'data-aisep-private': '' } : { 'data-aisep-command': node.command }),
      onSubmit: (e) => {
        e.preventDefault();
        submitForm(e.currentTarget);
      },
    }, [
      !canSubmit && el('div', { class: 'dsl-query-problem', role: 'status' }, isEn
        ? 'This action is no longer available. Your input is kept; close and select the record again.'
        : '此操作当前不可用，输入已保留；请关闭后重新选择记录。'),
      !query && ui.unconfirmedForms.has(formKey) && el('div', { class: 'dsl-query-problem', role: 'status' }, [
        el('span', {}, isEn
          ? 'The previous submission is unconfirmed. Read and check the records before continuing.'
          : '上次提交结果未确认，请先读取并核对记录。'),
        !ui.banner?.retry && el('button', { type: 'button', class: 'dsl-btn v-secondary sz-sm dsl-read-retry', disabled: ui.busy,
          onClick: () => { ui.recovery ||= { kind: 'unknown' }; retryRead(); } }, isEn ? 'Read again' : '重新读取'),
        el('button', { type: 'button', class: 'dsl-btn v-secondary sz-sm dsl-read-retry',
          disabled: !ui.unconfirmedForms.get(formKey)?.checked || ui.busy,
          onClick: () => { ui.unconfirmedForms.delete(formKey); render(); } },
        isEn ? 'I checked, continue editing' : '我已核对，继续编辑'),
      ]),
      ...defs.map((f) => {
        const controlId = `dsl-${node.id}-${row?._id ?? 'root'}-${f.name}`.replace(/[^a-zA-Z0-9_-]/gu, '_');
        let currentVal = draft[f.name] ?? '';
        const inputSpec = cmdInputsById.get(f.name);
        if (inputSpec?.type === 'time' && typeof currentVal === 'string' && currentVal.endsWith('Z')) {
          const date = new Date(currentVal);
          if (Number.isFinite(date.getTime())) {
            const localIso = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString();
            currentVal = localIso.endsWith(':00.000Z') ? localIso.slice(0, 16)
              : localIso.endsWith('.000Z') ? localIso.slice(0, 19) : localIso.slice(0, 23);
          }
        }
        const refEntity = parseRefEntity(inputSpec?.type);
        const refRows = refEntity ? rowsForEntity(refEntity) : [];
        let resolvedOptions = Array.isArray(f.options) && f.options.length
          ? f.options.map((opt) => ({
              value: opt.value,
              label: (!opt.label || opt.label === opt.value)
                ? resolveEnumLabel(opt.value, { entityId: cmdDef?.target?.entity || entityCtx, cmdId: cmdDef?.id, fieldId: f.name })
                : opt.label,
            }))
          : null;
        if (!resolvedOptions && refEntity && refRows.length > 0) {
          resolvedOptions = refRows.map((rr) => ({
            value: String(rr._id),
            label: `#${rr._id} · ${summarizeEntityRow(refEntity, rr)}`,
          }));
        } else if (!resolvedOptions && inputSpec?.type === 'enum' && Array.isArray(inputSpec.values)) {
          resolvedOptions = inputSpec.values.map((v) => ({
            value: v,
            label: resolveEnumLabel(v, { entityId: cmdDef?.target?.entity || entityCtx, cmdId: cmdDef?.id, fieldId: f.name }),
          }));
        }

        let inputEl, inputGroup;
        if (resolvedOptions && resolvedOptions.length > 0) {
          inputEl = el('select', {
            name: f.name, 'data-aisep-input': f.name, required: f.required,
            onChange: (e) => { draft[f.name] = e.target.value; ui.dirtyForms.add(formKey); },
          }, [
            (!f.required || query) && el('option', { value: '', selected: currentVal === '' }, '—'),
            ...resolvedOptions.map((opt) => el('option', { value: opt.value, selected: String(currentVal) === String(opt.value) }, opt.label || opt.value)),
          ]);
          if (!query && currentVal === '' && f.required && resolvedOptions[0]) {
            draft[f.name] = resolvedOptions[0].value;
            inputEl.value = resolvedOptions[0].value;
          }
        } else if (f.widget === 'minute-of-day' && inputSpec?.type === 'integer') {
          const fieldKey = `${formKey}:${f.name}`;
          const clockText = minuteOfDayText(currentVal);
          const rawMode = ui.rawMinuteFields.has(fieldKey) || (currentVal !== '' && clockText === null);
          if (rawMode) {
            let switchToClock;
            inputEl = el('input', {
              type: 'number', name: f.name, 'data-aisep-input': f.name, required: f.required,
              value: String(currentVal),
              onInput: (e) => {
                draft[f.name] = e.target.value;
                ui.dirtyForms.add(formKey);
                switchToClock.disabled = e.target.value !== '' && minuteOfDayText(e.target.value) === null;
              },
            });
            switchToClock = el('button', {
              type: 'button', class: 'dsl-btn v-ghost sz-sm',
              disabled: currentVal !== '' && clockText === null,
              onClick: () => { ui.rawMinuteFields.delete(fieldKey); render(); },
            }, isEn ? 'Choose time' : '按时分选择');
            inputGroup = el('div', { class: 'dsl-time-controls' }, [inputEl, switchToClock]);
          } else {
            let endOfDay;
            inputEl = el('input', {
              type: 'time', step: '60', name: f.name, 'data-aisep-input': f.name,
              required: f.required && clockText !== '24:00', value: clockText === '24:00' ? '' : (clockText || ''),
              onInput: (e) => {
                const match = /^(\d{2}):(\d{2})$/u.exec(e.target.value);
                draft[f.name] = match ? Number(match[1]) * 60 + Number(match[2]) : '';
                ui.dirtyForms.add(formKey);
                e.target.required = Boolean(f.required);
                endOfDay.setAttribute('aria-pressed', 'false');
              },
            });
            endOfDay = el('button', {
              type: 'button', class: 'dsl-btn v-ghost sz-sm', 'aria-pressed': String(clockText === '24:00'),
              'data-aisep-time-boundary': '1440',
              'aria-label': isEn ? `Set ${f.label || f.name} to 24:00` : `将${f.label || f.name}设为 24:00`,
              onClick: () => {
                draft[f.name] = 1440;
                ui.dirtyForms.add(formKey);
                inputEl.value = '';
                inputEl.required = false;
                endOfDay.setAttribute('aria-pressed', 'true');
              },
            }, '24:00');
            const rawButton = el('button', {
              type: 'button', class: 'dsl-btn v-ghost sz-sm', 'data-aisep-minute-raw': '',
              onClick: () => { ui.rawMinuteFields.add(fieldKey); render(); },
            }, isEn ? 'Minutes' : '分钟数');
            inputGroup = el('div', { class: 'dsl-time-controls' }, [inputEl, endOfDay, rawButton]);
          }
        } else if (f.widget === 'textarea') {
          inputEl = el('textarea', {
            name: f.name, 'data-aisep-input': f.name, required: f.required,
            ...(query && inputSpec?.type === 'text' ? { maxLength: inputSpec.maxLength } : {}),
            placeholder: f.placeholder || '',
            onInput: (e) => { draft[f.name] = e.target.value; ui.dirtyForms.add(formKey); },
          });
          inputEl.value = String(currentVal);
        } else if (f.widget === 'checkbox') {
          inputEl = el('input', {
            type: 'checkbox', name: f.name, 'data-aisep-input': f.name, checked: Boolean(currentVal),
            onChange: (e) => { draft[f.name] = e.target.checked; ui.dirtyForms.add(formKey); },
          });
        } else {
          const isNumeric = f.widget === 'number' || inputSpec?.type === 'integer' || Boolean(refEntity);
          inputEl = el('input', {
            type: isNumeric ? 'number' : f.widget === 'datetime-local' ? 'datetime-local' : 'text',
            name: f.name, 'data-aisep-input': f.name, required: f.required,
            ...(query && inputSpec?.type === 'integer' ? { min: inputSpec.min, max: inputSpec.max, step: 1 } : {}),
            ...(query && refEntity ? { min: 1, step: 1 } : {}),
            ...(query && inputSpec?.type === 'time' ? { step: '0.001' } : {}),
            ...(query && inputSpec?.type === 'text' ? { maxLength: inputSpec.maxLength } : {}),
            placeholder: f.placeholder || (refEntity ? (isEn ? 'Record ID' : '请输入关联记录编号') : ''),
            value: String(currentVal),
            onInput: (e) => { draft[f.name] = e.target.value; ui.dirtyForms.add(formKey); },
          });
        }
        inputEl.id = controlId;
        let fieldError = null;
        if (ui.fieldErrors?.formKey === formKey && ui.fieldErrors.names.has(f.name)) {
          const hintId = `${controlId}-error`;
          const fieldLabel = f.label || resolveInputLabel(cmdDef, f.name);
          fieldError = el('span', { id: hintId, class: 'dsl-field-error' }, isEn
            ? `Please enter ${fieldLabel}. Your input has been kept.`
            : `请填写「${fieldLabel}」，输入已保留。`);
          inputEl.setAttribute('aria-invalid', 'true');
          inputEl.setAttribute('aria-describedby', hintId);
          inputEl.addEventListener('input', () => {
            ui.fieldErrors?.names.delete(f.name);
            if (!ui.fieldErrors?.names.size) ui.fieldErrors = null;
            inputEl.removeAttribute('aria-invalid');
            inputEl.removeAttribute('aria-describedby');
            fieldError.remove();
          });
        }
        const anchor = { ...(query ? { query: cmdDef.id } : { command: node.command }), field: f.name };
        applyOverrides(inputEl, `${node.id}::input.${f.name}`, `Input · ${f.label || f.name}`, { ...anchor, part: `input.${f.name}` });
        const labelEl = f.label && applyOverrides(
          el('label', { for: controlId }, f.label),
          `${node.id}::label.${f.name}`, `Label · ${f.label}`, { ...anchor, part: `label.${f.name}` },
        );
        return el('div', { class: 'dsl-field' }, [labelEl, inputGroup || inputEl, fieldError]);
      }),
      el('div', { class: 'dsl-form-foot' }, [
        !query && Boolean(ui.overlay) && el('button', {
          type: 'button',
          class: 'dsl-btn v-ghost',
          onClick: closeOverlay,
        }, isEn ? 'Cancel' : '取消'),
        query && el('button', { type: 'button', class: 'dsl-btn v-ghost',
          onClick: () => clearQuery(cmdDef, formKey) }, isEn ? 'Clear' : '清空'),
        applyOverrides(
          el('button', {
            type: 'submit',
            class: 'dsl-btn v-primary',
            ...(!query && { 'data-aisep-submit': '1' }),
            disabled: ui.busy || !canSubmit || (!query && ui.unconfirmedForms.has(formKey)),
            onClick: (e) => {
              e.preventDefault();
              if (!formEl.noValidate && typeof formEl.reportValidity === 'function' && !formEl.reportValidity()) return;
              submitForm(formEl);
            },
          }, query ? (isEn ? 'Search' : '查询') : (node.submitLabel || labelFor('commands', node.command, node.command))),
          `${node.id}::submit`, `Submit · ${query ? cmdDef.id : (node.submitLabel || node.command)}`,
          { ...(query ? { query: cmdDef.id } : { command: node.command }), part: 'submit' },
        ),
      ]),
    ]);
    return applyOverrides(formEl, node.id, `Form · ${query ? cmdDef.id : node.command}`,
      { ...(query ? { query: cmdDef.id } : { command: node.command }), part: 'form' });
  }

  function queryFormTargets(root, overlayNode) {
    const targets = new Map();
    function walk(node) {
      if (!node || typeof node !== 'object' || !roleVisible(node.visibleTo)) return;
      const def = node.query && findContractQuery(node.query);
      if (def?.input?.length && findCapQuery(node.query)) {
        const rank = ['table', 'repeat', 'tree'].includes(node.type) ? 2 : 1;
        if (!targets.has(node.query) || rank > targets.get(node.query).rank) targets.set(node.query, { id: node.id, rank });
      }
      if (node.type === 'tabs') {
        const items = (node.items || []).filter(item => roleVisible(item.visibleTo));
        const selected = items.find(item => item.id === ui.tabByNode.get(node.id)) || items[0];
        walk(selected?.content);
        return;
      }
      if (node.type === 'stepper') {
        const steps = (node.steps || []).filter(step => roleVisible(step.visibleTo));
        walk(steps[Math.min(steps.length - 1, Math.max(0, ui.stepByNode.get(node.id) || 0))]?.content);
        return;
      }
      if (node.type === 'repeat') return;
      for (const slot of ['children', 'headerActions']) if (Array.isArray(node[slot])) node[slot].forEach(walk);
      if (!['modal', 'drawer'].includes(node.type)) {
        if (node.content) walk(node.content);
        if (node.item) walk(node.item);
      }
    }
    walk(root);
    walk(overlayNode);
    return new Map([...targets].map(([id, target]) => [id, target.id]));
  }

  function renderNode(node, row = null, entityCtx = null, skipQueryForm = false) {
    if (!node || typeof node !== 'object' || !roleVisible(node.visibleTo)) return null;

    if (!skipQueryForm && !row && node.query && activeQueryFormTargets.get(node.query) === node.id) {
      const definition = findContractQuery(node.query);
      const form = renderFormControl({ id: `query_${node.query}`, layout: 'inline' }, definition, null, definition.entity, true, { query: true });
      return el('div', { class: 'dsl-query-block' }, [form, renderNode(node, row, entityCtx, true)]);
    }

    const problem = queryProblem(node.query);
    if (problem && !['metric', 'workflow'].includes(node.type)) {
      return applyOverrides(readProblem(problem, queryProblemText(problem)), node.id, `Query · ${node.query}`, { query: node.query, part: 'query' });
    }

    if (node.type === 'stack') {
      const nodes = node.children || [];
      const children = nodes.map((c, i) => {
        const child = renderNode(c, row, entityCtx);
        if (!child || node.dir === 'h' || !duplicatesWorkflow(c, nodes[i + 1])) return child;
        return el('details', {
          class: 'dsl-summary-disclosure', 'data-summary-id': c.id, open: ui.expandedSummaries.has(c.id),
          onToggle: e => {
            // A detached node can still have a queued toggle event from an earlier render.
            if (!e.currentTarget.isConnected) return;
            if (e.currentTarget.open) ui.expandedSummaries.add(c.id); else ui.expandedSummaries.delete(c.id);
          },
        }, [el('summary', {}, isEn ? 'Show metrics' : '查看指标'), child]);
      }).filter(Boolean);
      if (!children.length) return null;
      if (node.dir === 'h' && children.length >= 2 && children.every((c) => c.classList?.contains('dsl-metric'))) {
        return applyOverrides(
          el('div', { class: `dsl-grid dsl-metric-grid${node.gap ? ` gap-${node.gap}` : ''}` }, children),
          node.id,
          `Metrics · ${node.id}`,
        );
      }
      const cls = ['dsl-stack', node.dir === 'h' ? 'dir-h' : '', node.gap ? `gap-${node.gap}` : '', node.align ? `align-${node.align}` : ''].filter(Boolean).join(' ');
      return applyOverrides(el('div', { class: cls }, children), node.id, `Stack · ${node.id}`);
    }

    if (node.type === 'grid') {
      const children = (node.children || []).map((c) => renderNode(c, row, entityCtx)).filter(Boolean);
      if (!children.length) return null;
      const allMetrics = children.every((c) => c.classList?.contains('dsl-metric'));
      if (allMetrics && children.length === 1) {
        children[0].classList.add('dsl-metric-standalone');
        return applyOverrides(el('div', { class: 'dsl-metric-row' }, children), node.id, `Grid · ${node.id}`);
      }
      if (allMetrics && children.length >= 2 && !Array.isArray(node.ratios)) {
        return applyOverrides(el('div', { class: `dsl-grid dsl-metric-grid${node.gap ? ` gap-${node.gap}` : ''}` }, children), node.id, `Grid · ${node.id}`);
      }
      const effectiveCols = Math.min(Math.max(1, node.cols || children.length), children.length, 6);
      const cols = Array.isArray(node.ratios) && node.ratios.length === children.length
        ? node.ratios.map((r) => `${r}fr`).join(' ')
        : `repeat(${effectiveCols}, minmax(0, 1fr))`;
      return applyOverrides(el('div', { class: `dsl-grid${node.gap ? ` gap-${node.gap}` : ''}`, style: { gridTemplateColumns: cols } }, children), node.id, `Grid · ${node.id}`);
    }

    if (node.type === 'tabs') {
      const items = node.items || [];
      if (!items.length) return null;
      const activeId = ui.tabByNode.get(node.id) || items[0].id;
      const activeTab = items.find((t) => t.id === activeId) || items[0];
      return applyOverrides(el('div', {}, [
        el('div', { class: 'dsl-tabs-bar', role: 'tablist' }, items.map((t) => applyOverrides(
          el('button', {
            type: 'button', role: 'tab', class: `dsl-tab-btn${t.id === activeTab.id ? ' active' : ''}`,
            onClick: () => { ui.tabByNode.set(node.id, t.id); render(); },
          }, t.label || t.id),
          `${node.id}::tab.${t.id}`, `Tab · ${t.label || t.id}`, { part: `tab.${t.id}` },
        ))),
        renderNode(activeTab.content, row, entityCtx),
      ]), node.id, `Tabs · ${node.id}`);
    }

    if (node.type === 'stepper') {
      const steps = node.steps || [];
      if (!steps.length) return null;
      const curIdx = Math.min(steps.length - 1, Math.max(0, ui.stepByNode.get(node.id) || 0));
      const active = steps[curIdx];
      return applyOverrides(el('div', { class: 'dsl-stepper' }, [
        el('div', { class: 'dsl-stepper-bar' }, steps.map((s, idx) => applyOverrides(
          el('button', {
            type: 'button', class: `dsl-step-pill${idx === curIdx ? ' active' : ''}`,
            onClick: () => { ui.stepByNode.set(node.id, idx); render(); },
          }, [el('span', { class: 'dsl-step-num' }, String(idx + 1)), s.label || s.id]),
          `${node.id}::step.${s.id}`, `Step · ${s.label || s.id}`, { part: `step.${s.id}` },
        ))),
        renderNode(active.content, row, entityCtx),
        el('div', { class: 'dsl-stepper-foot' }, [
          el('button', { type: 'button', class: 'dsl-btn', disabled: curIdx === 0, onClick: () => { ui.stepByNode.set(node.id, curIdx - 1); render(); } }, isEn ? 'Previous' : '上一步'),
          el('button', { type: 'button', class: 'dsl-btn v-primary', disabled: curIdx >= steps.length - 1, onClick: () => { ui.stepByNode.set(node.id, curIdx + 1); render(); } }, isEn ? 'Next' : '下一步'),
        ]),
      ]), node.id, `Stepper · ${node.id}`);
    }

    if (node.type === 'card') {
      const bodyChildren = (node.children || []).map((c) => renderNode(c, row, entityCtx)).filter(Boolean);
      const actions = (node.headerActions || []).map((c) => renderNode(c, row, entityCtx)).filter(Boolean);
      if (!bodyChildren.length && !actions.length && ((node.children || []).length || (node.headerActions || []).length)) return null;
      if (!bodyChildren.length && !actions.length && !node.title) return null;
      let edge = node.accentEdge && node.accentEdge !== 'none' ? `edge-${node.accentEdge}` : '';
      if (row && Array.isArray(node.toneWhen)) {
        for (const r of node.toneWhen) if (evalOp(row[r.field], r.op || 'eq', r.value)) edge = `edge-${r.tone || 'warning'}`;
      }
      const cls = ['dsl-card', node.surface && node.surface !== 'plain' ? `surface-${node.surface}` : '', edge].filter(Boolean).join(' ');
      const attrs = { class: cls };
      if (row && entityCtx && Number.isSafeInteger(row._id)) {
        attrs['data-aisep-entity'] = entityCtx;
        attrs['data-aisep-id'] = row._id;
      }
      const head = (node.title || node.subtitle || actions.length) ? applyOverrides(el('div', { class: 'dsl-card-head' }, [
        el('div', {}, [
          node.title && applyOverrides(el('h3', {}, node.title), `${node.id}::title`, `Card Title · ${node.title}`, { part: 'title' }),
          node.subtitle && applyOverrides(el('div', { class: 'dsl-card-sub' }, node.subtitle), `${node.id}::subtitle`, `Card Subtitle · ${node.subtitle}`, { part: 'subtitle' }),
        ]),
        actions.length > 0 && el('div', { class: 'dsl-card-actions' }, actions),
      ]), `${node.id}::header`, `Card Header · ${node.title || node.id}`, { part: 'header' }) : null;
      return applyOverrides(el('article', attrs, [head, ...bodyChildren]), node.id, `Card · ${node.title || node.id}`);
    }

    if (node.type === 'metric') {
      if (!findCapQuery(node.query)) return null;
      const rows = rowsFor(node.query, node.filter);
      const fallbackEmpty = node.emptyValue !== undefined ? node.emptyValue : '—';
      let val = problem ? '—' : rows.length;
      if (problem) { /* A failed or unrun query is not a zero. */ }
      else if ((node.aggregate === 'sum' || node.aggregate === 'avg') && node.field) {
        const values = rows.map(r => r[node.field]).filter(v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))).map(Number);
        val = values.length ? values.reduce((a, v) => a + v, 0) : fallbackEmpty;
        if (values.length && node.aggregate === 'avg') val = Math.round(val / values.length * 10) / 10;
      }
      else if (node.aggregate === 'first' && node.field) val = rows[0]?.[node.field] ?? fallbackEmpty;
      else if (node.aggregate === 'last' && node.field) val = rows.at(-1)?.[node.field] ?? fallbackEmpty;
      const filterKey = node.filter ? `${node.filter.field}:${node.filter.op || 'eq'}:${node.filter.value}` : 'all';
      const labelEl = applyOverrides(el('span', { class: 'dsl-metric-label' }, node.label || node.id), `${node.id}::label`, `Metric Label · ${node.label || node.id}`, { query: node.query, filterKey, part: 'label' });
      const valEl = applyOverrides(el('span', { class: 'dsl-metric-val', ...(problem && { title: queryProblemText(problem), 'aria-label': queryProblemText(problem) }) }, `${val}${problem ? '' : (node.unit || '')}`), `${node.id}::value`, `Metric Value · ${node.label || node.id}`, { query: node.query, field: node.field, filterKey, part: 'value' });
      const metricAttrs = { class: 'dsl-metric' };
      if (node.tone && node.tone !== 'neutral') metricAttrs['data-tone'] = node.tone;
      return applyOverrides(el('div', metricAttrs, [labelEl, valEl]), node.id, `Metric · ${node.label || node.id}`, { query: node.query, filterKey, part: 'metric' });
    }

    if (node.type === 'progress') {
      if (!findCapQuery(node.query)) return null;
      const rows = rowsFor(node.query, node.filter);
      const raw = rows[0]?.[node.field];
      const num = raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : null;
      const pct = num === null ? 0 : Math.max(0, Math.min(100, Math.round((num / (Number(node.max) || 100)) * 100)));
      const labelEl = applyOverrides(el('span', { class: 'dsl-progress-label' }, node.label || node.id), `${node.id}::label`, `Progress Label · ${node.label || node.id}`, { query: node.query, part: 'label' });
      const valEl = applyOverrides(el('span', { class: 'dsl-progress-val' }, num === null ? '—' : `${num}${node.unit || '%'}`), `${node.id}::value`, `Progress Value · ${node.label || node.id}`, { query: node.query, field: node.field, part: 'value' });
      const barEl = applyOverrides(el('div', { class: `dsl-progress-fill${node.tone ? ` t-${node.tone}` : ''}`, style: { width: `${pct}%` } }), `${node.id}::bar`, `Progress Bar · ${node.label || node.id}`, { query: node.query, part: 'bar' });
      return applyOverrides(el('div', { class: 'dsl-progress' }, [el('div', { class: 'dsl-progress-top' }, [labelEl, valEl]), el('div', { class: 'dsl-progress-track' }, barEl)]), node.id, `Progress · ${node.label || node.id}`);
    }

    if (node.type === 'chart') {
      if (!findCapQuery(node.query)) return null;
      return renderChartSvg(node, rowsFor(node.query, node.filter));
    }

    if (node.type === 'workflow') {
      const qId = node.query || (contract.queries || []).find((q) => q.entity === node.entity)?.id;
      if (qId && !findCapQuery(qId)) return null;
      const rows = qId ? rowsFor(qId) : [];
      const states = node.states || [];
      if (!states.length) return null;
      const sourceLabel = qId && findContractQuery(qId)?.where !== true ? queryDisplayLabel(qId) : '';
      const items = [];
      states.forEach((st, idx) => {
        const count = !qId || queryProblem(qId) ? '—' : rows.filter((r) => r[node.field] === st.id).length;
        items.push(applyOverrides(
          el('span', { class: `dsl-wf-step tone-${st.tone || 'neutral'}` }, `${st.label || st.id} · ${count}`),
          `${node.id}::step.${st.id}`, `Workflow State · ${st.label || st.id}`, { field: node.field, part: `step.${st.id}` },
        ));
        if (idx < states.length - 1) items.push(el('span', { class: 'dsl-wf-arrow' }, '→'));
      });
      return applyOverrides(el('div', { class: 'dsl-workflow' }, [
        applyOverrides(el('span', { class: 'dsl-wf-title' }, node.label || node.field || 'Flow'), `${node.id}::label`, `Workflow Title`, { part: 'label' }),
        ...items,
        sourceLabel && el('span', { class: 'dsl-wf-scope' }, isEn ? `Scope: ${sourceLabel}` : `统计范围：${sourceLabel}`),
      ]), node.id, `Workflow · ${node.label || node.id}`);
    }

    if (node.type === 'callout') {
      return applyOverrides(el('div', { class: `dsl-callout t-${node.tone || 'info'}` }, [
        node.title && applyOverrides(el('div', { class: 'dsl-callout-title' }, node.title), `${node.id}::title`, `Callout Title`, { part: 'title' }),
        node.body && applyOverrides(el('div', { class: 'dsl-callout-body' }, node.body), `${node.id}::body`, `Callout Body`, { part: 'body' }),
      ]), node.id, `Callout · ${node.title || node.id}`);
    }

    if (node.type === 'tree') {
      if (!findCapQuery(node.query)) return null;
      const rows = rowsFor(node.query, node.filter);
      const pField = node.parentField || 'parentId';
      const lField = node.labelField || 'title';
      const byParent = new Map();
      for (const r of rows) {
        const key = r[pField] ?? null;
        if (!byParent.has(key)) byParent.set(key, []);
        byParent.get(key).push(r);
      }
      const selId = ui.selectedTreeRow.get(node.id) ?? rows[0]?._id;
      const rendered = [];
      function emit(pid, depth) {
        for (const r of byParent.get(pid) || []) {
          rendered.push(applyOverrides(
            el('button', {
              type: 'button',
              class: `dsl-tree-node${r._id === selId ? ' active' : ''}`,
              style: { paddingLeft: `${10 + depth * 18}px` },
              onClick: () => {
                ui.selectedTreeRow.set(node.id, r._id);
                if (node.selectCommand && findCapCommand(node.selectCommand)) {
                  const cmdDef = findContractCommand(node.selectCommand);
                  const inp = cmdDef?.target?.by ? { [cmdDef.target.by]: r._id } : {};
                  runCommand(node.selectCommand, inp);
                } else render();
              },
            }, [
              el('span', {}, `${depth > 0 ? '└ ' : '▸ '}${r[lField] ?? r._id}`),
              node.metaField && r[node.metaField] && el('span', { class: 'dsl-tree-kind' }, String(r[node.metaField])),
            ]),
            `${node.id}::node.${r._id}`, `Tree Node · ${r[lField] ?? r._id}`, { query: node.query, part: `node.${r._id}` },
          ));
          emit(r._id, depth + 1);
        }
      }
      emit(null, 0);
      return applyOverrides(el('div', { class: 'dsl-tree' }, rendered.length ? rendered : [el('div', { class: 'dsl-empty' }, node.emptyText || (isEn ? 'No items' : '暂无节点'))]), node.id, `Tree · ${node.id}`);
    }

    if (node.type === 'text') {
      if (node.query && !findCapQuery(node.query)) return null;
      let val;
      let resolvedEntity = entityCtx;
      if (node.field && row) {
        val = formatCellValue(entityCtx, node.field, row[node.field]);
      } else if (!row && node.query && node.field) {
        if (!findCapQuery(node.query)) return null;
        const qDef = findContractQuery(node.query);
        resolvedEntity = qDef?.entity || entityCtx;
        const lastRow = rowsFor(node.query, node.filter).at(-1);
        if (lastRow && lastRow[node.field] !== undefined && lastRow[node.field] !== null && lastRow[node.field] !== '') {
          val = formatCellValue(resolvedEntity, node.field, lastRow[node.field]);
        } else {
          val = node.emptyValue;
        }
      } else {
        val = node.text;
      }
      if (val === undefined || val === null || val === '') return null;
      const roleCls = node.role === 'display' ? 'dsl-text-display' : node.role === 'code' ? 'dsl-text-code' : node.role === 'title' ? 'dsl-text-title' : node.role === 'muted' ? 'dsl-text-muted' : 'dsl-text-body';
      const cls = [roleCls, node.mono ? 'dsl-mono' : '', node.align === 'right' ? 'dsl-align-right' : node.align === 'center' ? 'dsl-align-center' : ''].filter(Boolean).join(' ');
      const attrs = { class: cls };
      if (node.field) attrs['data-aisep-field'] = node.field;
      const anchor = node.field ? { ...(node.query ? { query: node.query } : {}), field: node.field, part: 'text' } : null;
      return applyOverrides(el('div', attrs, String(val)), node.id, `Text · ${node.field || node.id}`, anchor);
    }

    if (node.type === 'badge') {
      let raw = '';
      let resolvedEntity = entityCtx;
      if (row && node.field) {
        raw = row[node.field];
      } else if (!row && node.query && node.field) {
        if (!findCapQuery(node.query)) return null;
        const qDef = findContractQuery(node.query);
        resolvedEntity = qDef?.entity || entityCtx;
        const lastRow = rowsFor(node.query, node.filter).at(-1);
        if (!lastRow || lastRow[node.field] === undefined || lastRow[node.field] === null || lastRow[node.field] === '') {
          return null;
        }
        raw = lastRow[node.field];
      }
      const tone = node.toneMap?.[raw] || 'neutral';
      const attrs = { class: `dsl-badge tone-${tone}` };
      if (node.field) attrs['data-aisep-field'] = node.field;
      const anchor = node.field ? { ...(node.query ? { query: node.query } : {}), field: node.field, part: 'badge' } : null;
      return applyOverrides(el('span', attrs, formatCellValue(resolvedEntity, node.field, raw)), node.id, `Badge · ${node.field || node.id}`, anchor);
    }

    if (node.type === 'diff') {
      if (!row) return null;
      const before = row[node.beforeField], after = row[node.afterField];
      if (!after) return null;
      const beforeEl = applyOverrides(
        el('div', { class: 'dsl-diff-box dsl-diff-before' }, [el('div', { class: 'dsl-diff-label' }, node.beforeLabel || (isEn ? 'Before' : '当前正文')), el('div', { 'data-aisep-field': node.beforeField }, String(before ?? ''))]),
        `${node.id}::before`, `Diff Before (${node.beforeField})`, { field: node.beforeField, part: 'before' },
      );
      const afterEl = applyOverrides(
        el('div', { class: 'dsl-diff-box dsl-diff-after' }, [el('div', { class: 'dsl-diff-label' }, node.afterLabel || (isEn ? 'After' : '待审修订')), el('div', { 'data-aisep-field': node.afterField }, String(after))]),
        `${node.id}::after`, `Diff After (${node.afterField})`, { field: node.afterField, part: 'after' },
      );
      return applyOverrides(el('div', { class: 'dsl-diff' }, [beforeEl, afterEl]), node.id, 'Diff Comparison');
    }

    if (node.type === 'repeat') {
      if (!findCapQuery(node.query)) return null;
      const qDef = findContractQuery(node.query);
      const rows = rowsFor(node.query, node.filter);
      if (!rows.length) return applyOverrides(el('div', { class: 'dsl-empty' }, node.emptyText || (isEn ? 'No records yet' : '暂无记录')), node.id, `List · ${node.query}`);
      const textFeed = node.item?.type === 'text' && Boolean(node.item.field) && node.layout !== 'grid';
      const items = rows.map((r) => {
        const child = renderNode(node.item, r, qDef?.entity || entityCtx);
        if (!child) return null;
        const attrs = { class: textFeed ? 'dsl-repeat-item dsl-feed-item' : 'dsl-repeat-item' };
        if (qDef?.entity && Number.isSafeInteger(r._id)) {
          attrs['data-aisep-entity'] = qDef.entity;
          attrs['data-aisep-id'] = r._id;
        }
        return el('div', attrs, child);
      }).filter(Boolean);
      const wrap = node.layout === 'grid'
        ? el('div', { class: 'dsl-grid', style: { gridTemplateColumns: `repeat(${node.cols || 2}, minmax(0, 1fr))` } }, items)
        : el('div', { class: textFeed ? 'dsl-feed' : 'dsl-stack gap-sm' }, items);
      return applyOverrides(wrap, node.id, `List · ${node.query}`, { query: node.query, part: 'repeat' });
    }

    if (node.type === 'table') {
      if (!findCapQuery(node.query)) return null;
      const qDef = findContractQuery(node.query);
      const allRows = rowsFor(node.query, node.filter);
      const searchQ = (ui.tableSearch.get(node.id) || '').trim().toLowerCase();
      const cols = node.columns || [];
      const descriptionField = cols.find(c => !String(c.field).startsWith('_') && c.kind !== 'number' && c.kind !== 'badge')?.field;
      // Keep identifying, descriptive, numerical and status columns in a narrow pane.
      // Every projected field remains available in the record detail.
      const primaryFields = new Set([
        ...cols.filter(c => c.field === '_id').map(c => c.field),
        ...cols.filter(c => !String(c.field).startsWith('_') && c.kind !== 'number' && c.kind !== 'badge').slice(0, 2).map(c => c.field),
        ...cols.filter(c => c.kind === 'number').slice(0, 1).map(c => c.field),
        ...cols.filter(c => c.kind === 'badge' || (c.toneMap && Object.keys(c.toneMap).length)).slice(0, 1).map(c => c.field),
      ]);
      const secondary = col => {
        const explicitlyStyled = overridesList.some(o => o?.target === `${node.id}::col.${col.field}` || o?.target === `${node.id}::th.${col.field}`
          || (o?.semanticAnchor?.query === node.query && o.semanticAnchor.field === col.field));
        return cols.length > 5 && !primaryFields.has(col.field) && !explicitlyStyled ? 'dsl-secondary-column' : undefined;
      };
      const statusCol = cols.find((c) => c.kind === 'badge' || (c.toneMap && Object.keys(c.toneMap).length > 0));
      const statusValues = statusCol
        ? [...new Set(allRows.map((r) => r[statusCol.field]).filter((v) => v !== null && v !== undefined && v !== ''))]
        : [];
      const activeStatus = ui.tableFilter.get(node.id) || '__all__';
      const statusFiltered = (statusCol && activeStatus !== '__all__' && statusValues.includes(activeStatus))
        ? allRows.filter((r) => r[statusCol.field] === activeStatus)
        : allRows;
      const rows = searchQ
        ? statusFiltered.filter((r) => cols.some((col) => String(r[col.field] ?? '').toLowerCase().includes(searchQ)
          || formatCellValue(qDef?.entity, col.field, r[col.field], col.kind).toLowerCase().includes(searchQ)))
        : statusFiltered;
      const rowActionsSpec = (node.rowActions || []).map((entry, idx) => {
        if (typeof entry === 'string' && entry.trim()) {
          const cmdId = entry.trim();
          const cmd = findContractCommand(cmdId);
          const isDelete = Boolean(cmd?.effects?.some((e) => e.op === 'delete'));
          return {
            id: `${node.id}::act.${cmdId}`,
            type: 'button',
            command: cmdId,
            label: labelFor('commands', cmdId, cmdId),
            variant: isDelete ? 'danger' : idx === 0 ? 'primary' : 'secondary',
            size: 'sm',
          };
        }
        if (entry && typeof entry === 'object' && entry.type === 'button' && !entry.size) {
          return { ...entry, size: 'sm' };
        }
        return entry;
      }).filter((a) => a && typeof a === 'object');
      const autoRowForms = qDef?.entity ? (activeAutoRowActionsByEntity.get(qDef.entity) || []) : [];
      const visibleAutoForms = autoRowForms.filter((entry) => {
        const cap = findCapCommand(entry.formNode.command);
        return Boolean(cap && cap.availability !== 'unavailable' && cap.available !== false);
      });
      const filterPills = statusValues.length >= 2 ? el('div', { class: 'dsl-filter-pills', role: 'group' }, [
        el('button', {
          type: 'button',
          class: `dsl-filter-pill${activeStatus === '__all__' ? ' active' : ''}`,
          onClick: () => { ui.tableFilter.set(node.id, '__all__'); render(); },
        }, isEn ? 'All' : '全部'),
        ...statusValues.map((val) => el('button', {
          type: 'button',
          class: `dsl-filter-pill${activeStatus === val ? ' active' : ''}`,
          onClick: () => { ui.tableFilter.set(node.id, val); render(); },
        }, formatCellValue(qDef?.entity, statusCol.field, val))),
      ]) : null;

      const toolbarEl = allRows.length > 0 ? el('div', { class: 'dsl-table-toolbar' }, [
        el('div', { class: 'dsl-table-toolbar-left' }, [
          el('input', {
            type: 'search',
            class: 'dsl-table-search',
            value: ui.tableSearch.get(node.id) || '',
            placeholder: isEn ? 'Filter rows…' : '筛选关键词…',
            'aria-label': isEn ? 'Filter table' : '筛选表格',
            onInput: (e) => {
              const position = e.target.selectionStart;
              ui.tableSearch.set(node.id, e.target.value);
              render();
              const input = [...mount.querySelectorAll('[data-dsl-target]')].find(el => el.dataset.dslTarget === node.id)?.querySelector('.dsl-table-search');
              if (input) { input.focus(); if (position !== null) input.setSelectionRange(position, position); }
            },
          }),
          filterPills,
        ]),
        el('span', { class: 'dsl-table-count' }, (searchQ || activeStatus !== '__all__')
          ? (isEn ? `${rows.length} of ${allRows.length}` : `匹配 ${rows.length} / ${allRows.length} 条`)
          : (isEn ? `${allRows.length} record(s)` : `共 ${allRows.length} 条`)),
      ]) : null;

      if (!allRows.length) {
        const createNode = activeHoistedCreateNodes.find((m) => {
          const cmds = [...collectNodeCommands(m?.content)].filter((cId) => isCommandAvailable(cId));
          if (!cmds.length) return false;
          return !qDef?.entity || cmds.some((cId) => findContractCommand(cId)?.effects?.some((e) => e.entity === qDef.entity));
        });
        const ctaBtn = createNode ? el('button', {
          type: 'button',
          class: 'dsl-btn v-primary',
          onClick: () => {
            ui.overlay = { kind: createNode.type, title: createNode.title || createNode.triggerLabel, node: createNode.content, row: null, entityCtx: qDef?.entity || null };
            render();
          },
        }, `+ ${createNode.triggerLabel || createNode.title}`) : null;
        return applyOverrides(el('div', { class: 'dsl-empty dsl-empty-rich' }, [
          el('div', { class: 'dsl-empty-icon', 'aria-hidden': 'true' }, '○'),
          el('div', { class: 'dsl-empty-title' }, node.emptyText || (isEn ? 'No records yet' : '暂无记录')),
          el('div', { class: 'dsl-empty-sub' }, ctaBtn
            ? (isEn ? 'Create the first record to kick off the workflow.' : '当前工作区为空，录入第一条记录即可开始业务流转。')
            : (isEn ? 'Records visible to your current role will appear here.' : '此处显示当前身份可见的记录。')),
          ctaBtn,
        ]), node.id, `Table · ${node.query}`);
      }

      const thead = applyOverrides(
        el('thead', {}, el('tr', {}, [
          ...cols.map((col) => applyOverrides(
            el('th', { scope: 'col', class: secondary(col) }, col.label || col.field),
            `${node.id}::th.${col.field}`, `Column Header · ${col.label || col.field}`, { query: node.query, field: col.field, part: `th.${col.field}` },
          )),
          el('th', { scope: 'col', class: 'dsl-action-column', style: { textAlign: 'right' } }, isEn ? 'Actions' : '操作'),
        ])),
        `${node.id}::header`, `Table Header · ${node.id}`, { query: node.query, part: 'header' },
      );

      const tbody = el('tbody', {}, rows.length ? rows.map((r) => {
        let rowTone = '';
        for (const rule of node.rowToneWhen || []) {
          if (evalOp(r[rule.field], rule.op || 'eq', rule.value)) rowTone = rule.tone || 'warning';
        }
        const openDetail = () => {
          ui.overlay = {
              kind: 'detail',
              title: `${labelFor('entities', qDef?.entity || '', qDef?.entity || (isEn ? 'Record' : '记录'))} #${r._id}`,
              subtitle: summarizeEntityRow(qDef?.entity, r),
              row: r,
              entityCtx: qDef?.entity || entityCtx,
              columns: cols,
              tableId: node.id,
              query: node.query,
              rowActions: rowActionsSpec,
              autoForms: visibleAutoForms,
          };
          render();
        };
        const trAttrs = {
          class: ['dsl-row-clickable', rowTone ? `row-${rowTone}` : ''].filter(Boolean).join(' '),
          onClick: (e) => {
            if (e.target.closest('button, a, input, select, textarea, .dsl-row-actions')) return;
            openDetail();
          },
        };
        if (qDef?.entity && Number.isSafeInteger(r._id)) {
          trAttrs['data-aisep-entity'] = qDef.entity;
          trAttrs['data-aisep-id'] = r._id;
        }
        const explicitBtns = rowActionsSpec.map((a) => renderNode(a, r, qDef?.entity)).filter(Boolean);
        const autoBtns = visibleAutoForms.map((entry) => {
          const cap = findCapCommand(entry.formNode.command);
          if (Array.isArray(cap?.ids) && !cap.ids.includes(r._id)) return null;
          const btnLabel = entry.title || entry.formNode.submitLabel || labelFor('commands', entry.formNode.command, entry.formNode.command);
          return applyOverrides(el('button', {
            type: 'button',
            class: 'dsl-row-action-btn',
            disabled: ui.busy,
            'data-aisep-command': entry.formNode.command,
            onClick: () => {
              ui.overlay = {
                kind: 'drawer',
                title: btnLabel,
                subtitle: entry.subtitle || '',
                node: entry.formNode,
                row: r,
                query: node.query,
                entityCtx: qDef?.entity || entityCtx,
              };
              render();
            },
          }, btnLabel), `${entry.formNode.id}::trigger`, `Action · ${btnLabel}`, { command: entry.formNode.command, part: 'action' });
        }).filter(Boolean);
        const btns = [...explicitBtns, ...autoBtns];
        return el('tr', trAttrs, [
          ...cols.map((col) => {
            const raw = r[col.field];
            const display = formatCellValue(qDef?.entity, col.field, raw, col.kind);
            const rawStr = typeof raw === 'string' ? raw.trim() : '';
            const autoTone = {
              pending: 'warning', open: 'info', active: 'info', draft: 'neutral',
              approved: 'success', done: 'success', completed: 'success', passed: 'success',
              rejected: 'danger', failed: 'danger', cancelled: 'danger', blocked: 'danger', closed: 'neutral',
            }[rawStr.toLowerCase()];
            const isCodeLike = col.kind !== 'badge' && col.kind !== 'number' && /^[A-Z]{2,6}[-_][A-Z0-9_-]{2,20}$/u.test(rawStr);
            const isBadgeCell = Boolean(col.kind === 'badge' || autoTone);
            const cell = isBadgeCell
              ? el('span', { class: `dsl-badge tone-${col.toneMap?.[raw] || autoTone || 'neutral'}`, 'data-aisep-field': col.field }, display)
              : isCodeLike
                ? el('span', { class: 'dsl-code-chip', 'data-aisep-field': col.field }, display)
                : el('span', { 'data-aisep-field': col.field, class: col.kind === 'number' || typeof raw === 'number' ? 'dsl-mono' : '' }, display);
            const cls = [
              (isBadgeCell || isCodeLike) ? 'dsl-cell-nowrap' : '', secondary(col),
              col.field === descriptionField ? 'dsl-primary-column' : '',
              String(col.field).startsWith('_') ? 'dsl-meta-column' : '',
            ].filter(Boolean).join(' ');
            const creatorMark = col.field === '_createdBy' && isProvenCreator(qDef?.entity, r)
              ? el('span', { class: 'dsl-owner-mark' }, isEn ? 'Yours' : '我的') : null;
            return applyOverrides(el('td', { class: cls || undefined }, [cell, creatorMark]), `${node.id}::col.${col.field}`, `Column · ${col.label || col.field}`, { query: node.query, field: col.field, part: `col.${col.field}` });
          }),
          el('td', { class: 'dsl-action-column' }, el('div', { class: 'dsl-row-actions' }, [
            ...btns,
            el('button', { type: 'button', class: 'dsl-btn v-ghost sz-sm', onClick: openDetail }, isEn ? 'Details' : '详情'),
          ])),
        ]);
      }) : [el('tr', {}, el('td', { colspan: cols.length + 1, style: { textAlign: 'center', color: 'var(--muted)', padding: '20px' } }, isEn ? 'No matching rows.' : '无匹配记录'))]);
      return applyOverrides(el('div', { class: 'dsl-table-container' }, [toolbarEl, el('div', { class: 'dsl-table-wrap', tabindex: '0', role: 'region', 'aria-label': isEn ? 'Scrollable records' : '可横向滚动的记录' }, el('table', { class: 'dsl-table' }, [thead, tbody]))]), node.id, `Table · ${node.query}`);
    }

    if (node.type === 'drawer' || node.type === 'modal') {
      const nestedCommands = [...collectNodeCommands(node.content)];
      if (nestedCommands.length > 0 && !nestedCommands.some((cmdId) => isCommandAvailable(cmdId, row))) return null;
      return applyOverrides(el('button', {
        type: 'button',
        class: `dsl-btn v-${node.triggerVariant || 'primary'}`,
        onClick: () => { ui.overlay = { kind: node.type, title: node.title || node.triggerLabel, node: node.content, row, query: queryForRow(row), entityCtx }; render(); },
      }, node.triggerLabel || node.title || 'Open'), node.id, `Trigger · ${node.triggerLabel || node.title}`);
    }

    if (node.type === 'form') {
      const available = isCommandAvailable(node.command, row);
      const formKey = `${node.id}:${row?._id ?? 'root'}:r${row?._rev ?? 0}`;
      const keepDraft = ui.dirtyForms.has(formKey) || ui.overlay?.node === node;
      if (!available && !keepDraft) return null;
      const cmdDef = findContractCommand(node.command);
      return renderFormControl(node, cmdDef, row, entityCtx, available);
    }

    if (node.type === 'checkbox') {
      const capCmd = node.command ? findCapCommand(node.command) : null;
      if (node.command && (!capCmd || (row && Array.isArray(capCmd.ids) && !capCmd.ids.includes(row._id)))) return null;
      const checked = Boolean(row && node.field ? row[node.field] : false);
      const checkboxDef = findContractCommand(node.command);
      const checkboxInput = { ...(node.args || {}) };
      if (checkboxDef?.target?.by && row?._id !== undefined) checkboxInput[checkboxDef.target.by] = row._id;
      const unconfirmed = ui.unconfirmedActions.has(commandKey(node.command, coerceInputValues(checkboxDef, checkboxInput)));
      return applyOverrides(el('label', { class: 'dsl-checkbox' }, [
        el('input', {
          type: 'checkbox', checked, disabled: ui.busy || unconfirmed,
          onChange: () => {
            if (!node.command) return;
            const cmdDef = findContractCommand(node.command);
            const inp = { ...(node.args || {}) };
            if (cmdDef?.target?.by && row?._id !== undefined) inp[cmdDef.target.by] = row._id;
            runCommand(node.command, inp);
          },
        }),
        el('span', {}, (node.labelField && row?.[node.labelField]) ? String(row[node.labelField]) : (node.label || '')),
      ]), node.id, `Checkbox · ${node.label || node.id}`, { command: node.command, part: 'checkbox' });
    }

    if (node.type === 'button') {
      const capCmd = node.command ? findCapCommand(node.command) : null;
      if (node.command) {
        if (!capCmd || capCmd.availability === 'unavailable' || capCmd.available === false) return null;
        if (row && Array.isArray(capCmd.ids) && !capCmd.ids.includes(row._id)) return null;
      }
      const cmdDef = node.command ? findContractCommand(node.command) : null;
      const needsTopLevelTarget = Boolean(!row && cmdDef?.target?.by);
      const latestTargetId = needsTopLevelTarget && Array.isArray(capCmd?.ids) && capCmd.ids.length > 0
        ? capCmd.ids.at(-1)
        : undefined;
      const missingTarget = needsTopLevelTarget && latestTargetId === undefined;
      const staticArgs = node.args && typeof node.args === 'object' ? node.args : null;
      const extraInputs = (cmdDef?.input || []).filter((f) =>
        f.id !== cmdDef?.target?.by && !(staticArgs && Object.hasOwnProperty.call(staticArgs, f.id)),
      );
      const needsPromptForm = row
        ? extraInputs.length > 0
        : extraInputs.some((f) => f.required && f.default === undefined);
      const labelText = (node.labelField && row?.[node.labelField]) ? String(row[node.labelField]) : (node.label || labelFor('commands', node.command, node.command || 'Run'));
      const cls = ['dsl-btn', `v-${node.variant || 'secondary'}`, node.size ? `sz-${node.size}` : ''].filter(Boolean).join(' ');
      const directInput = staticArgs ? { ...staticArgs } : {};
      if (cmdDef?.target?.by && (row?._id !== undefined || latestTargetId !== undefined)) directInput[cmdDef.target.by] = row?._id ?? latestTargetId;
      const unconfirmed = !needsPromptForm && ui.unconfirmedActions.has(commandKey(node.command, coerceInputValues(cmdDef, directInput)));
      return applyOverrides(el('button', {
        type: 'button',
        class: cls,
        disabled: ui.busy || missingTarget || unconfirmed,
        'data-aisep-command': node.command || undefined,
        onClick: () => {
          if (!node.command || missingTarget) return;
          setBanner(null);
          if (needsPromptForm) {
            const targetRow = row || (latestTargetId !== undefined ? { _id: latestTargetId } : null);
            ui.overlay = {
              kind: row ? 'drawer' : 'modal',
              title: `${labelText}${targetRow?._id ? ` (#${targetRow._id})` : ''}`,
              node: { id: `auto_form_${node.id || node.command}`, type: 'form', command: node.command, submitLabel: labelText, ...(staticArgs && { presetInput: staticArgs }) },
              row: targetRow,
              query: queryForRow(row),
              entityCtx,
            };
            render();
          } else {
            const inp = staticArgs ? { ...staticArgs } : {};
            if (cmdDef?.target?.by) {
              if (row?._id !== undefined) inp[cmdDef.target.by] = row._id;
              else if (latestTargetId !== undefined) inp[cmdDef.target.by] = latestTargetId;
            }
            runCommand(node.command, inp);
          }
        },
      }, labelText), node.id, `Button · ${labelText}`, { command: node.command, part: 'button' });
    }

    return null;
  }

  function renderDetailOverlay(ov) {
    const r = ov.row || {};
    const ent = (contract.entities || []).find((e) => e.id === ov.entityCtx);
    const colMap = new Map((ov.columns || []).map((c) => [c.field, c]));
    const keys = [...new Set([
      ...(ov.columns || []).map((c) => c.field),
      ...Object.keys(r).filter((k) => !k.startsWith('_')),
      '_createdBy',
      '_createdAt',
      '_rev',
    ])].filter((k) => Object.prototype.hasOwnProperty.call(r, k) && r[k] !== undefined);

    const rowsEl = el('div', { class: 'dsl-detail-list' }, keys.map((k) => {
      const col = colMap.get(k);
      const label = col?.label
        || (k === '_id' ? '#' : k === '_rev' ? (isEn ? 'Revision' : '数据版本') : k === '_createdBy' ? (isEn ? 'Created by' : '创建人') : k === '_createdAt' ? (isEn ? 'Created at' : '创建时间') : labelFor('fields', `${ov.entityCtx}.${k}`, k));
      const raw = r[k];
      const formatted = formatCellValue(ov.entityCtx, k, raw, col?.kind);
      const fSpec = ent?.fields?.find((f) => f.id === k);
      const valEl = (col?.kind === 'badge' || fSpec?.type === 'enum')
        ? el('span', { class: `dsl-badge tone-${col?.toneMap?.[raw] || 'info'}`, 'data-aisep-field': k }, formatted)
        : el('span', { class: typeof raw === 'number' ? 'dsl-mono' : '', 'data-aisep-field': k }, formatted);
      if (col && ov.tableId) applyOverrides(valEl, `${ov.tableId}::col.${k}`, `Column · ${col.label || k}`, { query: ov.query, field: k, part: `col.${k}` });
      return el('div', { class: 'dsl-detail-item' }, [
        el('div', { class: 'dsl-detail-key' }, label),
        el('div', { class: 'dsl-detail-val' }, valEl),
      ]);
    }));

    const actionBtns = [
      ...(ov.rowActions || []).map((a) => renderNode(a, r, ov.entityCtx)).filter(Boolean),
      ...(ov.autoForms || []).map((entry) => {
        const cap = findCapCommand(entry.formNode.command);
        if (Array.isArray(cap?.ids) && !cap.ids.includes(r._id)) return null;
        const btnLabel = entry.title || entry.formNode.submitLabel || labelFor('commands', entry.formNode.command, entry.formNode.command);
        return el('button', {
          type: 'button',
          class: 'dsl-btn v-primary sz-sm',
          disabled: ui.busy,
          onClick: () => {
            ui.overlay = { kind: 'drawer', title: btnLabel, subtitle: entry.subtitle || '', node: entry.formNode, row: r, query: ov.query, entityCtx: ov.entityCtx };
            render();
          },
        }, btnLabel);
      }).filter(Boolean),
    ];

    const attrs = { class: 'dsl-detail-body' };
    if (ov.entityCtx && Number.isSafeInteger(r._id)) {
      attrs['data-aisep-entity'] = ov.entityCtx;
      attrs['data-aisep-id'] = r._id;
    }
    return el('div', attrs, [
      rowsEl,
      actionBtns.length > 0 && el('div', { class: 'dsl-detail-actions' }, actionBtns),
    ]);
  }

  function renderOverlay() {
    if (!ui.overlay) return null;
    const ov = ui.overlay;
    const contextText = ov.kind !== 'detail' && ov.row
      ? (ov.entityCtx ? summarizeEntityRow(ov.entityCtx, ov.row) : summarizeRow(ov.row))
      : '';
    return el('div', {
      class: `dsl-overlay${ov.kind === 'modal' ? ' is-modal' : ''}`,
      onClick: (e) => { if (e.target === e.currentTarget) closeOverlay(); },
    }, el('div', { class: 'dsl-sheet' }, [
      el('div', { class: 'dsl-sheet-head' }, [
        el('div', {}, [
          el('h3', {}, ov.title || ''),
          ov.subtitle && el('div', { class: 'dsl-card-sub' }, ov.subtitle),
        ]),
        el('button', { type: 'button', class: 'dsl-btn v-ghost sz-sm', 'aria-label': ov.kind === 'detail' ? (isEn ? 'Close details' : '关闭详情') : (isEn ? 'Close' : '关闭'), onClick: closeOverlay }, '✕'),
      ]),
      ui.banner && ui.banner.tone !== 'ok' && el('div', { class: 'dsl-inline-error', role: 'status', 'data-tone': ui.banner.tone }, [
        el('span', {}, ui.banner.text),
        readRetryButton(),
        el('button', { type: 'button', class: 'dsl-toast-close', 'aria-label': isEn ? 'Dismiss' : '关闭提示', onClick: dismissBanner }, '✕'),
      ]),
      contextText && el('div', { class: 'dsl-sheet-context' }, [
        el('strong', {}, contextText),
      ]),
      ov.kind === 'detail' ? renderDetailOverlay(ov) : renderNode(ov.node, ov.row || null, ov.entityCtx || null),
    ]));
  }

  function hoistViewLayout(rootNode, viewTitle = '') {
    const hoistedModals = [];
    const tableEntities = new Set();
    const rowActionsByEntity = new Map();

    // Pass 1: discover which entities have a table rendered on this view
    function findTables(n) {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'table' && n.query) {
        const qDef = findContractQuery(n.query);
        if (qDef?.entity && findCapQuery(n.query) && qDef.fields?.includes('_id')) tableEntities.add(qDef.entity);
      }
      for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(n[k])) n[k].forEach(findTables);
      for (const k of ['content', 'item']) if (n[k]) findTables(n[k]);
      if (Array.isArray(n.items)) n.items.forEach((it) => findTables(it?.content));
      if (Array.isArray(n.steps)) n.steps.forEach((st) => findTables(st?.content));
    }
    findTables(rootNode);

    function targetEntityOfForm(formNode) {
      if (!formNode || formNode.type !== 'form' || !formNode.command) return null;
      const cmdDef = findContractCommand(formNode.command);
      return cmdDef?.target?.entity || null;
    }

    // Pass 2: hoist header modals AND hoist parked row-targeted form cards into inline table row actions!
    function strip(n, insideCard) {
      if (!n || typeof n !== 'object') return n;
      if (!insideCard && (n.type === 'modal' || n.type === 'drawer')) {
        hoistedModals.push(n);
        return null;
      }
      if (!insideCard && n.type === 'card' && Array.isArray(n.children) && n.children.length === 1 && n.children[0]?.type === 'form') {
        const formNode = n.children[0];
        const targetEnt = targetEntityOfForm(formNode);
        if (targetEnt && tableEntities.has(targetEnt)) {
          if (!rowActionsByEntity.has(targetEnt)) rowActionsByEntity.set(targetEnt, []);
          rowActionsByEntity.get(targetEnt).push({
            title: n.title || formNode.submitLabel || labelFor('commands', formNode.command, formNode.command),
            subtitle: n.subtitle || '',
            formNode,
          });
          return null;
        }
      }
      if (!insideCard && n.type === 'form') {
        const targetEnt = targetEntityOfForm(n);
        if (targetEnt && tableEntities.has(targetEnt)) {
          if (!rowActionsByEntity.has(targetEnt)) rowActionsByEntity.set(targetEnt, []);
          rowActionsByEntity.get(targetEnt).push({
            title: n.submitLabel || labelFor('commands', n.command, n.command),
            subtitle: '',
            formNode: n,
          });
          return null;
        }
      }
      const nextCard = insideCard || n.type === 'card';
      if (Array.isArray(n.children)) {
        const hadModalChild = !insideCard && n.type === 'stack' && n.dir === 'h'
          && n.children.some((c) => c && (c.type === 'modal' || c.type === 'drawer'));
        const filtered = n.children.map((c) => strip(c, nextCard)).filter(Boolean);
        // If hoisting a header modal leaves only a redundant title text inside a horizontal header row, drop the empty header row
        if (hadModalChild && filtered.length === 1 && filtered[0]?.type === 'text' && filtered[0]?.role === 'title') {
          return null;
        }
        return { ...n, children: filtered };
      }
      return n;
    }
    let cleanedRoot = strip(rootNode, false);
    const normTitle = String(viewTitle || '').trim().toLowerCase();
    if (
      normTitle
      && cleanedRoot?.type === 'stack'
      && Array.isArray(cleanedRoot.children)
      && cleanedRoot.children[0]?.type === 'text'
      && cleanedRoot.children[0]?.role === 'title'
      && String(cleanedRoot.children[0]?.text || '').trim().toLowerCase() === normTitle
    ) {
      cleanedRoot = { ...cleanedRoot, children: cleanedRoot.children.slice(1) };
    }
    if (normTitle && cleanedRoot?.type === 'card' && String(cleanedRoot.title || '').trim().toLowerCase() === normTitle) {
      cleanedRoot = { ...cleanedRoot, title: '' };
    } else if (
      normTitle
      && cleanedRoot?.type === 'stack'
      && Array.isArray(cleanedRoot.children)
      && cleanedRoot.children[0]?.type === 'card'
      && String(cleanedRoot.children[0]?.title || '').trim().toLowerCase() === normTitle
    ) {
      cleanedRoot = {
        ...cleanedRoot,
        children: [{ ...cleanedRoot.children[0], title: '' }, ...cleanedRoot.children.slice(1)],
      };
    }
    return { cleanedRoot, hoisted: hoistedModals, rowActionsByEntity };
  }

  function resolveSubsystems(views) {
    const declared = Array.isArray(presentation.subsystems) ? presentation.subsystems : [];
    const byId = new Map();
    for (const s of declared) {
      if (s && typeof s.id === 'string' && s.id.trim()) {
        byId.set(s.id.trim(), { id: s.id.trim(), title: s.title || s.label || s.id.trim(), views: [] });
      }
    }
    let hasGroups = false;
    for (const v of views) {
      if (typeof v.group === 'string' && v.group.trim()) {
        hasGroups = true;
        const gid = v.group.trim();
        if (!byId.has(gid)) byId.set(gid, { id: gid, title: gid, views: [] });
        byId.get(gid).views.push(v);
      }
    }
    if (!hasGroups) return [];
    const grouped = [...byId.values()].filter((g) => g.views.length > 0);
    const ungrouped = views.filter((v) => !v.group);
    if (ungrouped.length && grouped.length) {
      grouped.push({ id: '__other__', title: isEn ? 'General' : '通用', views: ungrouped });
    }
    return grouped.length >= 2 ? grouped : [];
  }

  function render() {
    deferredFocusRender = false;
    // Native <details> updates `open` immediately, but delivers `toggle` later.
    // A focus/read refresh can render between those events, so capture the live
    // state before constructing the replacement tree.
    for (const detail of mount.querySelectorAll('.dsl-summary-disclosure[data-summary-id]')) {
      const id = detail.dataset.summaryId;
      if (detail.open) ui.expandedSummaries.add(id); else ui.expandedSummaries.delete(id);
    }
    const theme = presentation.theme || {};
    const views = visibleViews();
    const subsystems = resolveSubsystems(views);
    let activeSubsystem = null;
    let scopedViews = views;
    if (subsystems.length >= 2) {
      activeSubsystem = subsystems.find((s) => s.id === ui.subsystemId)
        || subsystems.find((s) => s.views.some((v) => v.id === ui.viewId))
        || subsystems[0];
      scopedViews = activeSubsystem.views;
    }
    const activeView = scopedViews.find((v) => v.id === ui.viewId) || scopedViews[0] || views[0];
    const brandName = presentation.brandTitle || activeView?.title || 'Workspace';

    const appWrap = applyOverrides(el('div', {
      class: 'dsl-app',
      'data-accent': theme.accent || 'indigo',
      'data-density': theme.density || 'comfortable',
      'data-radius': theme.radius || 'medium',
      'data-preset': theme.preset || 'clean-saas',
    }), 'app::shell', isEn ? 'App Canvas' : '应用画布背景');

    const toastEl = ui.banner && !(ui.overlay && ui.banner.tone !== 'ok')
      ? el('div', { class: 'dsl-toast', role: 'status', 'data-tone': ui.banner.tone }, [
          el('span', { class: 'dsl-toast-dot', 'aria-hidden': 'true' }, ui.banner.tone === 'ok' ? '✓' : '!'),
          el('span', { class: 'dsl-toast-text' }, ui.banner.text),
          readRetryButton(),
          el('button', {
            type: 'button',
            class: 'dsl-toast-close',
            'aria-label': isEn ? 'Dismiss' : '关闭提示',
            onClick: dismissBanner,
          }, '✕'),
        ])
      : null;

    const { cleanedRoot, hoisted, rowActionsByEntity } = activeView?.root
      ? hoistViewLayout(activeView.root, activeView.title || '')
      : { cleanedRoot: null, hoisted: [], rowActionsByEntity: new Map() };
    activeAutoRowActionsByEntity = rowActionsByEntity;
    activeHoistedCreateNodes = hoisted;
    activeQueryFormTargets = queryFormTargets(cleanedRoot, ui.overlay?.node);
    const headerButtons = hoisted.map((m) => renderNode(m)).filter(Boolean);

    let headerEl = null;
    if (activeView) {
      const titleEl = applyOverrides(
        el('h1', {}, activeView.title || brandName),
        `view.${activeView.id}::title`,
        `View Title · ${activeView.title || brandName}`,
        { part: 'view-title' },
      );
      headerEl = applyOverrides(el('div', { class: 'dsl-view-header' }, [
        el('div', { class: 'dsl-view-header-left' }, [titleEl]),
        headerButtons.length > 0 && el('div', { class: 'dsl-view-header-actions' }, headerButtons),
      ]), `view.${activeView.id}::header`, `View Header · ${activeView.title || brandName}`);
      if (titleEl.style.color && !headerEl.style.getPropertyValue('--accent')) {
        headerEl.style.setProperty('--accent', titleEl.style.color);
        headerEl.style.setProperty('--accent-ink', titleEl.style.color);
      }
    }
    const contentEl = capsUnavailable
      ? readProblem('error', isEn ? 'Current access and data could not be read.' : '无法读取当前权限和数据。')
      : activeView
        ? (renderNode(cleanedRoot) || el('div', { class: 'dsl-empty' }, isEn ? 'No available actions for this identity.' : '当前身份暂无可执行内容。'))
        : el('div', { class: 'dsl-empty' }, isEn ? 'No visible views.' : '暂无可见页面。');

    const markChar = String(brandName || 'A').trim().slice(0, 1).toUpperCase();

    if (subsystems.length >= 2) {
      const topBar = applyOverrides(el('header', { class: 'dsl-subsystem-bar' }, [
        applyOverrides(el('div', { class: 'dsl-subsystem-brand' }, [
          el('span', { class: 'dsl-brand-mark', 'aria-hidden': 'true' }, markChar),
          el('div', { class: 'dsl-sidebar-title' }, brandName),
        ]), 'app::brand', `App Brand · ${brandName}`, { part: 'brand' }),
        el('nav', { class: 'dsl-subsystem-tabs', role: 'tablist' }, subsystems.map((sub) => applyOverrides(el('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': sub.id === activeSubsystem.id ? 'true' : 'false',
          class: `dsl-subsystem-btn${sub.id === activeSubsystem.id ? ' active' : ''}`,
          onClick: () => {
            ui.subsystemId = sub.id;
            ui.viewId = sub.views[0]?.id || '';
            render();
          },
        }, sub.title), `app::sub.${sub.id}`, `Subsystem · ${sub.title}`, { part: `sub.${sub.id}` }))),
      ]), 'app::subsystems', isEn ? 'Subsystem Bar' : '子系统切换栏', { part: 'subsystems' });

      const sidebar = applyOverrides(el('aside', { class: 'dsl-sidebar' }, scopedViews.map((v, idx) => {
        const cnt = countForView(v);
        return applyOverrides(el('button', {
          type: 'button',
          class: `dsl-nav-btn${v.id === activeView?.id ? ' active' : ''}`,
          onClick: () => { ui.viewId = v.id; render(); },
        }, [
          navSvgIcon(idx),
          el('span', { class: 'dsl-nav-label' }, v.title || v.id),
          cnt !== null && el('span', { class: 'dsl-nav-count' }, String(cnt)),
        ]), `app::nav.${v.id}`, `Nav · ${v.title || v.id}`, { part: `nav.${v.id}` });
      })), 'app::sidebar', isEn ? 'Sidebar Navigation' : '左侧导航栏', { part: 'sidebar' });

      appWrap.appendChild(el('div', { class: 'dsl-shell-platform' }, [
        topBar,
        el('div', { class: 'dsl-shell-sidebar' }, [
          sidebar,
          el('main', { class: 'dsl-main-area' }, [headerEl, contentEl]),
        ]),
      ]));
    } else if (presentation.navigation === 'sidebar' && views.length > 1) {
      const sidebar = applyOverrides(el('aside', { class: 'dsl-sidebar' }, [
        applyOverrides(el('div', { class: 'dsl-sidebar-brand' }, [
          el('span', { class: 'dsl-brand-mark', 'aria-hidden': 'true' }, markChar),
          el('div', { class: 'dsl-sidebar-title' }, brandName),
        ]), 'app::brand', `App Brand · ${brandName}`, { part: 'brand' }),
        ...views.map((v, idx) => {
          const cnt = countForView(v);
          return applyOverrides(el('button', {
            type: 'button',
            class: `dsl-nav-btn${v.id === activeView?.id ? ' active' : ''}`,
            onClick: () => { ui.viewId = v.id; render(); },
          }, [
            navSvgIcon(idx),
            el('span', { class: 'dsl-nav-label' }, v.title || v.id),
            cnt !== null && el('span', { class: 'dsl-nav-count' }, String(cnt)),
          ]), `app::nav.${v.id}`, `Nav · ${v.title || v.id}`, { part: `nav.${v.id}` });
        }),
      ]), 'app::sidebar', isEn ? 'Sidebar Navigation' : '左侧导航栏', { part: 'sidebar' });

      appWrap.appendChild(el('div', { class: 'dsl-shell-sidebar' }, [
        sidebar,
        el('main', { class: 'dsl-main-area' }, [headerEl, contentEl]),
      ]));
    } else {
      const topNav = views.length > 1
        ? applyOverrides(el('nav', { class: 'dsl-toptabs' }, views.map((v) => applyOverrides(el('button', {
            type: 'button',
            class: `dsl-btn${v.id === activeView?.id ? ' v-primary' : ' v-ghost'}`,
            onClick: () => { ui.viewId = v.id; render(); },
          }, v.title || v.id), `app::nav.${v.id}`, `Nav · ${v.title || v.id}`, { part: `nav.${v.id}` }))), 'app::sidebar', isEn ? 'Top Navigation' : '顶部导航栏', { part: 'sidebar' })
        : null;
      appWrap.appendChild(el('main', { class: 'dsl-shell-single' }, [topNav, headerEl, contentEl]));
    }

    const actionNotice = unconfirmedActionNotice();
    if (actionNotice) appWrap.prepend(actionNotice);
    const overlayEl = renderOverlay();
    const roots = [appWrap, toastEl, overlayEl].filter(Boolean);
    mount.replaceChildren(roots.length > 1 ? el('div', {}, roots) : appWrap);
  }

  function renderPreservingFocus() {
    const active = document.activeElement;
    const id = active && mount.contains(active) ? active.id : '';
    const table = active?.matches?.('.dsl-table-search') ? active.closest('[data-dsl-target]')?.dataset.dslTarget : '';
    const summary = active?.matches?.('summary') ? active.closest('.dsl-summary-disclosure')?.dataset.summaryId : '';
    const selection = typeof active?.selectionStart === 'number'
      ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    render();
    const next = id ? document.getElementById(id) : table
      ? [...mount.querySelectorAll('[data-dsl-target]')].find(node => node.dataset.dslTarget === table)?.querySelector('.dsl-table-search')
      : summary ? [...mount.querySelectorAll('.dsl-summary-disclosure[data-summary-id]')]
        .find(node => node.dataset.summaryId === summary)?.querySelector('summary') : null;
    if (!next) return;
    next.focus({ preventScroll: true });
    if (selection && typeof next.setSelectionRange === 'function') {
      try { next.setSelectionRange(...selection); } catch { /* Input type has no selection. */ }
    }
  }

  function refreshOnReturn() {
    if (!capsLoaded || ui.refreshing || ui.busy || document.visibilityState !== 'visible') return;
    refreshAll({ preserveFocus: true }).catch((err) => {
      ui.recovery ||= { kind: 'read' };
      setBanner(recoveryBanner(ui.recovery));
      renderPreservingFocus();
    });
  }
  document.addEventListener('pointerdown', (event) => {
    if (mount.contains(event.target)) pointerDownInMount = true;
  }, true);
  function finishPointer() {
    pointerDownInMount = false;
    // The sandbox form bridge schedules its fallback submit in the click
    // task. Let that task run before replacing its still-connected form.
    if (deferredFocusRender) setTimeout(() => setTimeout(() => {
      if (!pointerDownInMount && deferredFocusRender) renderPreservingFocus();
    }, 0), 0);
  }
  document.addEventListener('pointerup', finishPointer, true);
  document.addEventListener('pointercancel', finishPointer, true);
  window.addEventListener('blur', finishPointer);
  window.addEventListener('focus', refreshOnReturn);
  document.addEventListener('visibilitychange', refreshOnReturn);

  refreshAll().catch(() => {
    ui.recovery ||= { kind: 'read' };
    setBanner(recoveryBanner(ui.recovery));
    render();
  });
})();
