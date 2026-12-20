// The shared layout math contains no sample requirements, data or behavior.
import {normalizeCanvasLayout, migrateCanvasLayout, toggleCanvasPane, canvasMetrics,
  resizeCanvasLayout, keyboardCanvasLayout} from '../design-preview/layout.js?v=20261125live2';

// The approved composition has one conversation and one canvas. The previous
// three-pane preference (conversation | canvas | current understanding) is retired;
// its obsolete understanding pane and widths are migrated away, never restored.
export const WORKSPACE_LAYOUT_KEY = 'aisep.studio.workspace-layout/2';
export const LEGACY_WORKSPACE_LAYOUT_KEYS = Object.freeze(['aisep.studio.workspace-layout/1']);
const sides = ['left', 'right'];
const names = {left: 'conversation', right: 'canvas'};
const keys = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);
const pixels = value => `${Math.max(0, value).toFixed(3)}px`;

function readStoredPreferences(storage) {
  let raw = null;
  try { raw = storage?.getItem(WORKSPACE_LAYOUT_KEY) ?? null; } catch { raw = null; }
  if (raw) {
    try { return {layout: normalizeCanvasLayout(JSON.parse(raw)), migrated: false}; } catch { return {layout: normalizeCanvasLayout(null), migrated: false}; }
  }
  for (const key of LEGACY_WORKSPACE_LAYOUT_KEYS) {
    let legacy = null;
    try { legacy = storage?.getItem(key) ?? null; } catch { legacy = null; }
    if (!legacy) continue;
    try { return {layout: migrateCanvasLayout(JSON.parse(legacy)), migrated: true}; } catch { return {layout: normalizeCanvasLayout(null), migrated: true}; }
  }
  return {layout: normalizeCanvasLayout(null), migrated: false};
}

export function mountWorkspaceLayout({root, left, canvas, toggles = {}, storage, locale='en'} = {}) {
  if (!root || !left || !canvas) throw new TypeError('Workspace layout requires its root, conversation and canvas panes.');
  const panes = {left, right: canvas};
  const document = root.ownerDocument;
  const window = document.defaultView ?? globalThis;
  let preferences = storage;
  if (preferences === undefined) { try { preferences = window.localStorage; } catch { preferences = null; } }
  const stored = readStoredPreferences(preferences);
  const zh = locale === 'zh-CN';
  let layout = stored.layout;
  let compactSide = 'right';
  const compact = () => window.matchMedia?.('(max-width: 760px)').matches === true;
  // Compact mode never overwrites desktop visibility or the user's divider.
  function visibleLayout() {
    if (compact()) return {...layout,left:compactSide==='left',right:compactSide==='right'};
    if (layout.conversationWidth!==null) return layout;
    return {...layout,conversationWidth:Math.min(480,Math.max(320,Math.round((width()-6)*0.36)))};
  }
  let destroyed = false;
  let drag = null;
  const unbind = [];
  const restore = [];
  const rootStyle = {gridTemplateColumns: root.style.gridTemplateColumns, gridTemplateRows: root.style.gridTemplateRows};
  const rootLayout = root.dataset.workspaceLayout;
  const rootStorage = root.dataset.workspaceLayoutStorage;
  const rootResizing = root.dataset.workspaceResizing;
  root.dataset.workspaceLayout = 'true';
  if (stored.migrated) root.dataset.workspaceLayoutMigrated = '1';
  const separators = [document.createElement('div')];

  function listen(node, event, handler) {
    node.addEventListener(event, handler);
    unbind.push(() => node.removeEventListener(event, handler));
  }
  function restoreDataset(node, key, value) {
    if (value === undefined) delete node.dataset[key];
    else node.dataset[key] = value;
  }
  function save() {
    if (!preferences || destroyed) return;
    try {
      preferences.setItem(WORKSPACE_LAYOUT_KEY, JSON.stringify(layout));
      root.dataset.workspaceLayoutStorage = 'saved';
    } catch { root.dataset.workspaceLayoutStorage = 'unavailable'; }
  }
  function width() { return Math.max(0, Number(root.getBoundingClientRect().width) || 0); }
  function refresh() {
    if (destroyed) return null;
    const shown = visibleLayout();
    const metrics = canvasMetrics(shown, width());
    const columns = [];
    metrics.visible.forEach((side, index) => {
      if (index) columns.push(pixels(metrics.separator));
      columns.push(pixels(metrics.widths[side]));
    });
    root.style.gridTemplateColumns = columns.join(' ');
    root.style.gridTemplateRows = 'minmax(0, 1fr)';
    for (const side of sides) {
      const pane = panes[side];
      pane.hidden = !shown[side];
      pane.style.gridColumn = String(Math.max(0,metrics.visible.indexOf(side)) * 2 + 1);
      pane.style.gridRow = '1';
      const button = toggles[side];
      if (button) {
        button.setAttribute('aria-expanded', String(shown[side]));
        button.setAttribute('aria-pressed', String(shown[side]));
        button.setAttribute('aria-controls', pane.id);
        const label = compact() ? (zh ? (side==='left'?'对话':'画布') : names[side])
          : zh ? `${shown[side] ? '隐藏' : '显示'}${side === 'left' ? '对话' : '画布'}` : `${shown[side] ? 'Hide' : 'Show'} ${names[side]}`;
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label);
        button.dataset.label = label;
      }
    }
    separators.forEach((divider, index) => {
      const before = metrics.visible[index];
      const after = metrics.visible[index + 1];
      divider.hidden = !after;
      if (!after) return;
      divider.dataset.before = before;
      divider.style.gridColumn = String(index * 2 + 2);
      divider.style.gridRow = '1';
      divider.setAttribute('aria-label', zh ? '调整对话和画布宽度' : `Resize ${names[before]} and ${names[after]}`);
      divider.setAttribute('aria-controls', `${panes[before].id} ${panes[after].id}`);
      divider.setAttribute('aria-valuemin', Math.round(metrics.minima[before]));
      divider.setAttribute('aria-valuemax', Math.round(metrics.widths[before] + metrics.widths[after] - metrics.minima[after]));
      divider.setAttribute('aria-valuenow', Math.round(metrics.widths[before]));
      divider.setAttribute('aria-valuetext', `${Math.round(metrics.widths[before])} ${zh ? '像素' : 'pixels'}`);
    });
    return metrics;
  }
  function finishDrag(persist = true) {
    const current = drag;
    drag = null;
    delete root.dataset.workspaceResizing;
    if (!current) return;
    try {
      if (current.divider.hasPointerCapture(current.pointerId)) current.divider.releasePointerCapture(current.pointerId);
    } catch { /* Capture can already be lost after an OS interruption. */ }
    if (persist) save();
  }
  for (const side of sides) {
    const pane = panes[side];
    const previous = {hidden: pane.hidden, id: pane.id,
      gridColumn: pane.style.gridColumn, gridRow: pane.style.gridRow, key: pane.dataset.workspacePane};
    pane.id ||= `${root.id || 'aisep-workspace'}-${side}`;
    pane.dataset.workspacePane = side;
    restore.push(() => {
      pane.hidden = previous.hidden; pane.id = previous.id;
      pane.style.gridColumn = previous.gridColumn; pane.style.gridRow = previous.gridRow;
      restoreDataset(pane, 'workspacePane', previous.key);
    });
    const button = toggles[side];
    if (!button) continue;
    const attributes = ['aria-expanded', 'aria-pressed', 'aria-controls', 'aria-label', 'title'];
    const previousAttributes = attributes.map(name => [name, button.getAttribute(name)]);
    restore.push(() => previousAttributes.forEach(([name, value]) => {
      if (value === null) button.removeAttribute(name);
      else button.setAttribute(name, value);
    }));
    listen(button, 'click', () => {
      finishDrag();
      if(compact()){compactSide=side;refresh();return;}
      layout = normalizeCanvasLayout(toggleCanvasPane(layout, side));
      if (!layout[side] && pane.contains(document.activeElement)) button.focus();
      refresh(); save();
    });
  }
  for (const divider of separators) {
    divider.className = 'studio-workspace-divider';
    divider.tabIndex = 0;
    divider.setAttribute('role', 'separator');
    divider.setAttribute('aria-orientation', 'vertical');
    listen(divider, 'pointerdown', event => {
      if (event.button !== 0 || divider.hidden || !width()) return;
      finishDrag();
      const before = divider.dataset.before;
      const metrics = canvasMetrics(visibleLayout(), width());
      drag = {divider, pointerId: event.pointerId, x: event.clientX,
        before, startWidth: metrics.widths[before], layout: {...layout}};
      divider.setPointerCapture(event.pointerId);
      root.dataset.workspaceResizing = 'true';
      divider.focus(); event.preventDefault();
    });
    listen(divider, 'pointermove', event => {
      if (!drag || drag.divider !== divider || drag.pointerId !== event.pointerId) return;
      const resized=resizeCanvasLayout(drag.layout, width(), drag.before, drag.startWidth + event.clientX - drag.x);
      layout = {...layout,conversationWidth:resized.conversationWidth};
      refresh(); event.preventDefault();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(divider, type, event => {
      if (drag?.divider === divider && drag.pointerId === event.pointerId) finishDrag();
    });
    listen(divider, 'keydown', event => {
      if (!keys.has(event.key) || divider.hidden || !width()) return;
      finishDrag();
      const resized=keyboardCanvasLayout(visibleLayout(), event.key, width(), divider.dataset.before);
      layout = {...layout,conversationWidth:resized.conversationWidth};
      refresh(); save(); event.preventDefault();
    });
    root.append(divider);
  }
  let observer = null;
  if (typeof window.ResizeObserver === 'function') {
    observer = new window.ResizeObserver(() => refresh());
    observer.observe(root);
  } else if (typeof window.addEventListener === 'function') listen(window, 'resize', refresh);
  refresh();
  // The retired three-pane preference is superseded once, so later loads never
  // reconsider the obsolete understanding pane or its widths.
  if (stored.migrated) save();
  return {refresh, showCompact(side){if(sides.includes(side)){compactSide=side;refresh();}},
    metrics: () => canvasMetrics(visibleLayout(), width()), layout: () => ({...layout}), destroy() {
    if (destroyed) return;
    finishDrag(false);
    destroyed = true;
    observer?.disconnect();
    unbind.forEach(remove => remove());
    separators.forEach(divider => divider.remove());
    restore.forEach(reset => reset());
    Object.assign(root.style, rootStyle);
    restoreDataset(root, 'workspaceLayout', rootLayout);
    restoreDataset(root, 'workspaceLayoutStorage', rootStorage);
    restoreDataset(root, 'workspaceResizing', rootResizing);
    delete root.dataset.workspaceLayoutMigrated;
  }};
}
