// Layout preferences are independent of the sample's semantic and business state.
export const defaultLayout = Object.freeze({ratio: 0.3, left: true, right: true});
export function normalizeLayout(value, legacyMode) {
  if (!value || typeof value !== 'object') return {...defaultLayout, left: legacyMode !== 'prototype'};
  const ratio = Number.isFinite(value.ratio) ? Math.max(0.05, Math.min(0.95, value.ratio)) : defaultLayout.ratio;
  const left = typeof value.left === 'boolean' ? value.left : true;
  const right = typeof value.right === 'boolean' ? value.right : true;
  if (typeof value.understanding !== 'boolean' && !Number.isFinite(value.understandingRatio)) return {ratio, left: left || !right, right};
  const understanding = typeof value.understanding === 'boolean' ? value.understanding : true;
  return {ratio, left: left || (!right && !understanding), right, understanding,
    understandingRatio: Number.isFinite(value.understandingRatio) ? Math.max(0.05, Math.min(0.9, value.understandingRatio)) : 0.23};
}
export function togglePaneVisibility(layout, side) {
  const next = normalizeLayout(layout);
  if (side === 'understanding' || typeof next.understanding === 'boolean') {
    if (!['left', 'right', 'understanding'].includes(side)) return next;
    next[side] = !next[side];
    if (!next.left && !next.right && !next.understanding) next[side === 'left' ? 'right' : 'left'] = true;
    return next;
  }
  if (side !== 'left' && side !== 'right') return next;
  next[side] = !next[side];
  if (!next.left && !next.right) next[side === 'left' ? 'right' : 'left'] = true;
  return next;
}

// The third pane is an additive preference. Legacy two-pane helpers remain stable.
export function normalizeWorkspaceLayout(value) {
  const next = normalizeLayout(value);
  next.understanding = typeof value?.understanding === 'boolean' ? value.understanding : true;
  next.understandingRatio = Number.isFinite(value?.understandingRatio)
    ? Math.max(0.05, Math.min(0.9, value.understandingRatio)) : 0.23;
  if (next.ratio + next.understandingRatio > 0.95) {
    const scale = 0.95 / (next.ratio + next.understandingRatio);
    next.ratio *= scale;
    next.understandingRatio *= scale;
  }
  return next;
}
export function workspaceMetrics(layout, containerWidth) {
  const current = normalizeWorkspaceLayout(layout);
  const visible = ['left', 'right', 'understanding'].filter(side => current[side]);
  const total = Math.max(0, Number(containerWidth) || 0);
  const separator = Math.min(8, total / Math.max(1, visible.length - 1));
  const usable = Math.max(0, total - separator * (visible.length - 1));
  const preferred = {left: current.ratio, right: 1 - current.ratio - current.understandingRatio, understanding: current.understandingRatio};
  const minimum = {left: 280, right: 360, understanding: 240};
  const minimumSum = visible.reduce((sum, side) => sum + minimum[side], 0);
  const scale = Math.min(1, usable / Math.max(minimumSum, 1));
  const minima = Object.fromEntries(visible.map(side => [side, minimum[side] * scale]));
  const widths = {left: 0, right: 0, understanding: 0};
  let free = [...visible];
  let remaining = usable;
  while (free.length) {
    const sum = free.reduce((value, side) => value + preferred[side], 0);
    const below = free.filter(side => remaining * preferred[side] / sum < minima[side]);
    if (!below.length) {
      free.forEach(side => { widths[side] = remaining * preferred[side] / sum; });
      break;
    }
    below.forEach(side => { widths[side] = minima[side]; remaining -= minima[side]; });
    free = free.filter(side => !below.includes(side));
  }
  return {widths, minima, visible, total, usable, separator};
}
export function resizeWorkspace(layout, containerWidth, before, preferredWidth) {
  const current = normalizeWorkspaceLayout(layout);
  const metrics = workspaceMetrics(current, containerWidth);
  const index = metrics.visible.indexOf(before);
  const after = metrics.visible[index + 1];
  if (!after) return current;
  const pair = metrics.widths[before] + metrics.widths[after];
  const width = Math.max(metrics.minima[before], Math.min(pair - metrics.minima[after], preferredWidth));
  const weights = {left: current.ratio, right: 1 - current.ratio - current.understandingRatio, understanding: current.understandingRatio};
  const pairWeight = weights[before] + weights[after];
  weights[before] = pair ? pairWeight * width / pair : pairWeight / 2;
  weights[after] = pairWeight - weights[before];
  return {...current, ratio: weights.left, understandingRatio: weights.understanding};
}
export function keyboardWorkspace(layout, key, containerWidth, before) {
  const metrics = workspaceMetrics(layout, containerWidth);
  const after = metrics.visible[metrics.visible.indexOf(before) + 1];
  if (!after) return normalizeWorkspaceLayout(layout);
  const pair = metrics.widths[before] + metrics.widths[after];
  const desired = key === 'Home' ? metrics.minima[before] : key === 'End' ? pair - metrics.minima[after]
    : metrics.widths[before] + (key === 'ArrowLeft' ? -24 : key === 'ArrowRight' ? 24 : 0);
  return resizeWorkspace(layout, containerWidth, before, desired);
}
export function splitMetrics(preferredRatio, containerWidth) {
  const width = Math.max(0, Number(containerWidth) || 0);
  const separator = Math.min(12, width);
  const usable = Math.max(0, width - separator);
  const scale = Math.min(1, usable / 640);
  const minimum = 280 * scale;
  const maximum = usable - 360 * scale;
  const preferred = Number.isFinite(preferredRatio) ? preferredRatio : defaultLayout.ratio;
  const left = Math.max(minimum, Math.min(maximum, usable * preferred));
  return {left, right: Math.max(0, usable - left), separator, usable,
    ratio: usable ? left / usable : preferred,
    minRatio: usable ? minimum / usable : 0,
    maxRatio: usable ? maximum / usable : 1};
}
export function keyboardRatio(ratio, key, containerWidth) {
  const current = splitMetrics(ratio, containerWidth);
  if (key === 'Home') return current.minRatio;
  if (key === 'End') return current.maxRatio;
  const direction = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
  return splitMetrics(current.ratio + direction * 24 / Math.max(current.usable, 1), containerWidth).ratio;
}

/* ---------------------------------------------------------------------------
 * Two-pane production workspace: conversation + canvas.
 * The approved composition has no third understanding pane; understanding is a
 * canvas subview. These helpers are additive so the three-pane preview math
 * above stays stable for its own review artifact.
 * ------------------------------------------------------------------------- */
export const defaultCanvasLayout = Object.freeze({conversationWidth: null, left: true, right: true});
export const CANVAS_PANE_MINIMA = Object.freeze({left: 300, right: 480});
// Initial production layout divides the space after the sidebar/divider equally.
// A saved user width is applied separately by canvasMetrics.
export function defaultConversationWidth(containerWidth) {
  const total = Math.max(0, Number(containerWidth) || 0);
  return Math.max(0, total - Math.min(6, total)) / 2;
}
export function normalizeCanvasLayout(value) {
  if (!value || typeof value !== 'object') return {...defaultCanvasLayout};
  const width = Number.isFinite(value.conversationWidth) && value.conversationWidth > 0
    ? Math.max(240, Math.min(1600, value.conversationWidth)) : null;
  let left = typeof value.left === 'boolean' ? value.left : true;
  let right = typeof value.right === 'boolean' ? value.right : true;
  if (!left && !right) left = true;
  return {conversationWidth: width, left, right};
}
/** Migrate the retired three-pane preference. The obsolete understanding pane is dropped. */
export function migrateCanvasLayout(legacy) {
  if (!legacy || typeof legacy !== 'object') return {...defaultCanvasLayout};
  const left = typeof legacy.left === 'boolean' ? legacy.left : true;
  const right = typeof legacy.right === 'boolean' ? legacy.right : true;
  // A legacy ratio described the conversation share of the whole three-pane row.
  // It is not a faithful pixel width for the two-pane row, so only visibility survives.
  return normalizeCanvasLayout({left, right, conversationWidth: null});
}
export function toggleCanvasPane(layout, side) {
  const next = normalizeCanvasLayout(layout);
  if (side !== 'left' && side !== 'right') return next;
  next[side] = !next[side];
  if (!next.left && !next.right) next[side === 'left' ? 'right' : 'left'] = true;
  return next;
}
export function canvasMetrics(layout, containerWidth) {
  const current = normalizeCanvasLayout(layout);
  const visible = ['left', 'right'].filter(side => current[side]);
  const total = Math.max(0, Number(containerWidth) || 0);
  const separator = visible.length > 1 ? Math.min(6, total) : 0;
  const usable = Math.max(0, total - separator * Math.max(0, visible.length - 1));
  const minimumSum = visible.reduce((sum, side) => sum + CANVAS_PANE_MINIMA[side], 0);
  const scale = Math.min(1, usable / Math.max(minimumSum, 1));
  const minima = Object.fromEntries(visible.map(side => [side, CANVAS_PANE_MINIMA[side] * scale]));
  const widths = {left: 0, right: 0};
  if (visible.length === 1) {
    widths[visible[0]] = usable;
    return {widths, minima, visible, total, usable, separator};
  }
  const maxLeft = Math.max(minima.left, usable - minima.right);
  const preferred = Number.isFinite(current.conversationWidth) ? current.conversationWidth : defaultConversationWidth(total);
  widths.left = Math.max(minima.left, Math.min(maxLeft, preferred));
  widths.right = Math.max(0, usable - widths.left);
  return {widths, minima, visible, total, usable, separator};
}
export function resizeCanvasLayout(layout, containerWidth, before, preferredWidth) {
  const current = normalizeCanvasLayout(layout);
  const metrics = canvasMetrics(current, containerWidth);
  const index = metrics.visible.indexOf(before);
  const after = metrics.visible[index + 1];
  if (!after) return current;
  const pair = metrics.widths[before] + metrics.widths[after];
  const width = Math.max(metrics.minima[before], Math.min(pair - metrics.minima[after], Number(preferredWidth) || 0));
  const left = before === 'left' ? width : pair - width;
  return {...current, conversationWidth: left};
}
export function keyboardCanvasLayout(layout, key, containerWidth, before) {
  const metrics = canvasMetrics(layout, containerWidth);
  const after = metrics.visible[metrics.visible.indexOf(before) + 1];
  if (!after) return normalizeCanvasLayout(layout);
  const pair = metrics.widths[before] + metrics.widths[after];
  const step = key === 'Home' ? metrics.minima[before] - metrics.widths[before]
    : key === 'End' ? pair - metrics.minima[after] - metrics.widths[before]
      : key === 'ArrowLeft' ? -24 : key === 'ArrowRight' ? 24 : 0;
  return resizeCanvasLayout(layout, containerWidth, before, metrics.widths[before] + step);
}
