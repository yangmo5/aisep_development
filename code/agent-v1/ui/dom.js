/* DOM 工具：原生 DOM、零依赖、所有动态文本只通过 textContent / 文本节点写入。
   本模块只提供安全的结构化构建路径，不提供直接拼接 HTML 字符串的入口。 */

/** 创建元素。attrs 支持 class/text/value/open/disabled/checked/selected/dataset/style/on/aria-*。 */
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = String(value);
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
      else if (key === 'on' && typeof value === 'object') {
        for (const [eventName, handler] of Object.entries(value)) node.addEventListener(eventName, handler);
      } else if (key === 'value') node.value = String(value);
      else if (key === 'open' || key === 'disabled' || key === 'checked' || key === 'selected' || key === 'hidden') {
        node[key] = Boolean(value);
      } else node.setAttribute(key, String(value));
    }
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function fragment(...children) {
  const frag = document.createDocumentFragment();
  append(frag, children);
  return frag;
}

/** 内联 SVG 图标（无外部资源）。未知名称返回一个空 span，调用方仍可正常渲染。 */
const ICON_PATHS = {
  plus: 'M8 3v10M3 8h10',
  menu: 'M2 4h12M2 8h12M2 12h12',
  image: 'M2 3h12v10H2V3zM3 11l3-3 2 2 3-3 3 3',
  send: 'M3 8l10-5-3 10-2.5-4.5L3 8z',
  stop: 'M4 4h8v8H4z',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.6M13 2v3h-3',
  chevron: 'M6 3l5 5-5 5',
  close: 'M4 4l8 8M12 4l-8 8',
  external: 'M9 3h4v4M13 3L7 9M11 11v2H3V5h2',
  file: 'M4 2h5l3 3v9H4V2zM9 2v3h3',
  code: 'M6 4L2 8l4 4M10 4l4 4-4 4',
  chart: 'M3 13V8M8 13V4M13 13V6',
  clock: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zM8 4v4l3 2',
  layers: 'M8 2l6 3-6 3-6-3 6-3zM2 8l6 3 6-3M2 11l6 3 6-3',
  play: 'M4 2l9 6-9 6V2z',
  warn: 'M8 2l6 11H2L8 2zM8 7v3M8 12h.01',
  sun: 'M8 2v2M8 12v2M2 8h2M12 8h2M4 4l1.4 1.4M10.6 10.6L12 12M4 12l1.4-1.4M10.6 5.4L12 4M8 5a3 3 0 1 0 0 6A3 3 0 0 0 8 5z',
  moon: 'M13 9.5A5.5 5.5 0 0 1 6.5 3 5.5 5.5 0 1 0 13 9.5z',
};

export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg'; // SVG XML 命名空间常量（不是网络请求）
  if (!ICON_PATHS[name]) {
    const span = document.createElement('span');
    if (cls) span.className = cls;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (cls) svg.setAttribute('class', cls);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICON_PATHS[name]);
  svg.appendChild(path);
  return svg;
}

export function badge(label, tone = '') {
  return el('span', { class: `chip${tone ? ` is-${tone}` : ''}` }, label);
}

export function timeText(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function timeAgo(iso) {
  if (!iso) return '';
  const value = new Date(iso).getTime();
  if (Number.isNaN(value)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - value) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m${String(Math.round(seconds % 60)).padStart(2, '0')}s`;
}

export function shortHash(hash, length = 10) {
  if (!hash) return '';
  const text = String(hash).replace(/^sha256:/, '');
  return text.length > length ? `${text.slice(0, length)}…` : text;
}

export function oneLine(value, limit = 120) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

export function prettyJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/* ---------------- 最小安全 Markdown ---------------- */

/** 行内格式：仅 **粗体** 与 `代码`，其余一律作为文本节点渲染。 */
function inlineMarkdown(source) {
  const frag = document.createDocumentFragment();
  const text = String(source ?? '');
  const pattern = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) frag.appendChild(document.createTextNode(text.slice(last, match.index)));
    const token = match[0];
    if (token.startsWith('**')) {
      frag.appendChild(el('strong', { text: token.slice(2, -2) }));
    } else {
      frag.appendChild(el('code', { text: token.slice(1, -1) }));
    }
    last = match.index + token.length;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return frag;
}

/** 最小 Markdown 渲染：标题 / 无序列表 / 有序列表 / 代码块 / 引用 / 分隔线 / 段落。 */
export function renderMarkdown(source) {
  const root = document.createDocumentFragment();
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const isBlockStart = (line) =>
    /^\s*```/.test(line) ||
    /^#{1,4}\s+/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^\s*([-*_])\1{2,}\s*$/.test(line);

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = line.match(/^\s*```\s*([\w#+-]*)\s*$/);
    if (fence) {
      const code = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      root.appendChild(el('pre', { text: code.join('\n') }));
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const node = el(`h${level}`);
      node.appendChild(inlineMarkdown(heading[2]));
      root.appendChild(node);
      index += 1;
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      root.appendChild(el('hr'));
      index += 1;
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const list = el('ul');
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        const item = el('li');
        item.appendChild(inlineMarkdown(lines[index].replace(/^\s*[-*+]\s+/, '')));
        list.appendChild(item);
        index += 1;
      }
      root.appendChild(list);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const list = el('ol');
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        const item = el('li');
        item.appendChild(inlineMarkdown(lines[index].replace(/^\s*\d+[.)]\s+/, '')));
        list.appendChild(item);
        index += 1;
      }
      root.appendChild(list);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^>\s?/, ''));
        index += 1;
      }
      const block = el('blockquote');
      block.appendChild(inlineMarkdown(quote.join('\n')));
      root.appendChild(block);
      continue;
    }
    const paragraph = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    if (paragraph.length) {
      const node = el('p');
      for (let i = 0; i < paragraph.length; i += 1) {
        if (i > 0) node.appendChild(el('br'));
        node.appendChild(inlineMarkdown(paragraph[i]));
      }
      root.appendChild(node);
    } else {
      index += 1;
    }
  }
  return root;
}

export function markdown(text) {
  return el('div', { class: 'md' }, renderMarkdown(text));
}

/* ---------------- 弹窗 ---------------- */

let modalCloseHandler = null;

export function openModal({ title = '', body = null, actions = [], wide = false, onClose = null }) {
  const root = document.getElementById('modal-root');
  if (!root) return { close: () => {} };
  closeModal();
  root.hidden = false;

  const close = () => {
    root.hidden = true;
    clear(root);
    document.removeEventListener('keydown', onKeyDown);
    modalCloseHandler = null;
    if (typeof onClose === 'function') onClose();
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };
  modalCloseHandler = close;
  document.addEventListener('keydown', onKeyDown);

  const head = el('div', { class: 'modal-head' },
    el('h3', { text: title }),
    el('button', { class: 'btn ghost small', type: 'button', title: 'Close', 'aria-label': 'Close', on: { click: close } }, icon('close')),
  );
  const bodyEl = el('div', { class: 'modal-body' });
  if (body) bodyEl.appendChild(body instanceof Node ? body : document.createTextNode(String(body)));
  const foot = el('div', { class: 'modal-foot' });
  for (const action of actions) {
    foot.appendChild(el('button', {
      class: `btn${action.primary ? ' primary' : ''}${action.danger ? ' danger' : ''}`,
      type: 'button',
      disabled: Boolean(action.disabled),
      on: { click: action.onClick },
    }, action.label));
  }
  const modal = el('div', { class: `modal${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true' }, head, bodyEl, foot);
  const mask = el('div', { class: 'modal-mask' }, modal);
  mask.addEventListener('mousedown', (event) => {
    if (event.target === mask) close();
  });
  root.appendChild(mask);
  return {
    close,
    body: bodyEl,
    modal,
    footer: foot,
  };
}

export function closeModal() {
  if (typeof modalCloseHandler === 'function') {
    const handler = modalCloseHandler;
    modalCloseHandler = null;
    handler();
  }
}

/* ---------------- Toast ---------------- */

export function toast(message, tone = 'info', timeout = 4200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = el('div', { class: `toast${tone === 'danger' ? ' is-danger' : tone === 'ok' ? ' is-ok' : ''}`, role: 'status' },
    el('div', { class: 'toast-msg', text: String(message) }),
    el('button', { class: 'toast-close', type: 'button', title: 'Close', 'aria-label': 'Dismiss notification', on: { click: () => node.remove() } }, '×'),
  );
  root.appendChild(node);
  window.setTimeout(() => {
    if (node.isConnected) node.remove();
  }, timeout);
}
