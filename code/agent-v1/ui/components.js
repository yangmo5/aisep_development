// ui/components.js：AISEP Workbench 自研小组件。
// 不依赖任何 UI 框架/组件库；只用 dom.js 的 el/icon。

import { el, icon } from './dom.js';

const TONES = new Set(['neutral', 'ok', 'warn', 'bad', 'info']);

/** 状态 badge：统一 chip 语义。 */
export function statusBadge(label, tone = 'neutral', extra = {}) {
  const safeTone = TONES.has(tone) ? tone : 'neutral';
  return el('span', { ...extra, class: `chip ui-badge is-${safeTone} ${extra.class || ''}`.trim() }, label);
}

/** 指标：数字在上，标签在下。 */
export function stat(value, label, { tone = '', hint = '' } = {}) {
  return el('div', { class: `ui-stat ${tone ? `is-${tone}` : ''}`.trim(), title: hint || label },
    el('b', { text: String(value ?? 0) }),
    el('span', { text: label }),
  );
}

/** 分段控件：返回容器，点击后调用 onSelect(id)。 */
export function segmented(options, active, onSelect = () => {}, { className = '' } = {}) {
  const wrap = el('div', { class: `ui-segmented ${className}`.trim(), role: 'tablist' });
  for (const option of options) {
    const item = typeof option === 'string' ? { id: option, label: option } : option;
    wrap.appendChild(el('button', {
      type: 'button',
      role: 'tab',
      class: `ui-segmented-item ${item.id === active ? 'is-active' : ''}`.trim(),
      'aria-selected': item.id === active ? 'true' : 'false',
      on: { click: () => onSelect(item.id) },
    }, item.icon ? icon(item.icon) : null, item.label));
  }
  return wrap;
}

/** 空状态：统一标题/说明/可选动作。 */
export function emptyState(title, description = '', action = null, { compact = false } = {}) {
  return el('div', { class: `ui-empty ${compact ? 'is-compact' : ''}`.trim() },
    el('div', { class: 'ui-empty-mark' }, icon('inbox')),
    el('div', { class: 'ui-empty-title', text: title }),
    description ? el('div', { class: 'ui-empty-desc', text: description }) : null,
    action || null,
  );
}

/** 通用卡片：title/meta 可选，children 为内容。 */
export function card(title, meta, ...children) {
  return el('section', { class: 'ui-card' },
    (title || meta) ? el('div', { class: 'ui-card-head' },
      title ? el('h3', { text: title }) : null,
      meta ? el('span', { class: 'ui-card-meta', text: meta }) : null,
    ) : null,
    el('div', { class: 'ui-card-body' }, ...children),
  );
}

/** Inspector 小标题。 */
export function sectionHead(title, meta = '') {
  return el('div', { class: 'ui-section-head' },
    el('h3', { text: title }),
    meta ? el('span', { text: meta }) : null,
  );
}
