import {node as h, button, field} from '../shared/components/pilot.js';
const label = (key, count) => key === 'Annotation count' ? `${count} ${count === 1 ? 'circle' : 'circles'}`
  : key === 'Keyboard instructions' ? 'Add a circle, use arrow keys to move it, plus or minus to resize it, and Delete to remove it.'
    : key === 'Add an image note' ? 'Add an image note…' : key;

// Image annotations are deliberately normalized so a saved circle remains stable
// when the preview is resized or reopened on another screen.
export function normalizeCircle(circle) {
  if (!circle || typeof circle !== 'object') return null;
  const number = value => typeof value === 'number' && Number.isFinite(value) ? value : NaN;
  const x = number(circle.x);
  const y = number(circle.y);
  const r = number(circle.r);
  if (![x, y, r].every(Number.isFinite)) return null;
  return {x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)), r: Math.max(.01, Math.min(.5, r))};
}

export function normalizeAnnotations(value) {
  return Array.isArray(value) ? value.slice(0, 50).map(normalizeCircle).filter(Boolean) : [];
}

function safeItem(item) {
  return {
    ...item,
    annotations: normalizeAnnotations(item?.annotations),
    note: typeof item?.note === 'string' ? item.note : '',
  };
}

function svgNode(tag, attributes = {}) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'text') element.textContent = value;
    else element.setAttribute(key === 'className' ? 'class' : key, String(value));
  }
  return element;
}

function annotationSvg(annotations, image) {
  const width = image?.naturalWidth || 1000;
  const height = image?.naturalHeight || 1000;
  const shortEdge = Math.min(width, height);
  const svg = svgNode('svg', {className: 'image-annotation-overlay', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none',
    'aria-hidden': 'true'});
  annotations.forEach((circle, index) => {
    const group = svgNode('g', {className: 'image-annotation-mark'});
    group.append(svgNode('circle', {cx: circle.x * width, cy: circle.y * height, r: circle.r * shortEdge}),
      svgNode('text', {x: circle.x * width, y: Math.max(.035 * shortEdge, circle.y * height - circle.r * shortEdge - .015 * shortEdge),
        'font-size': .05 * shortEdge, text: String(index + 1)}));
    svg.append(group);
  });
  return svg;
}

function imageStage(item, annotations, options = {}) {
  const stage = h('div', {className: 'image-annotation-stage', 'data-image-id': item.id || ''});
  const image = h('img', {className: 'image-annotation-image', src: item.dataUrl, alt: item.name || label('Image')});
  const overlay = annotationSvg(annotations, image);
  image.addEventListener('load', () => {
    stage.style.setProperty('--image-ratio', image.naturalWidth / image.naturalHeight || 1);
    drawInteractiveOverlay(overlay, annotations, null, image);
  });
  stage.append(image, overlay);
  return stage;
}

/** Render a read-only preview. `onOpen` receives the original item. */
export function renderImagePreview(item, {onOpen = null, className = ''} = {}) {
  const safe = safeItem(item || {});
  const figure = h('figure', {className: `image-annotation-preview ${className}`.trim()});
  const stage = imageStage(safe, safe.annotations);
  if (onOpen) {
    stage.tabIndex = 0;
    stage.setAttribute('role', 'button');
    stage.setAttribute('aria-label', `${label('Edit image annotations')}: ${safe.name || label('Image')}`);
    stage.title = label('Edit image annotations');
    stage.addEventListener('click', () => onOpen(safe));
    stage.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(safe); }
    });
  }
  figure.append(stage, h('figcaption', {className: 'image-annotation-caption'},
    h('span', {text: safe.name || label('Image')}), safe.annotations.length ? h('span', {text: label('Annotation count', safe.annotations.length)}) : null));
  if (safe.note) figure.append(h('p', {className: 'image-annotation-note', text: safe.note}));
  return figure;
}

function drawInteractiveOverlay(svg, annotations, draft, image) {
  const source = annotationSvg([...annotations, ...(draft ? [draft] : [])], image);
  svg.setAttribute('viewBox', source.getAttribute('viewBox'));
  svg.replaceChildren(...source.children);
}

function pointInStage(event, stage) {
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  return {x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))};
}

/** Open a modal editor. Saving calls onSave with a new item; cancel leaves item untouched. */
export function openImageAnnotationEditor({item, onSave, returnFocus = document.activeElement} = {}) {
  const safe = safeItem(item || {});
  const annotations = normalizeAnnotations(safe.annotations).map(circle => ({...circle}));
  let draft = null;
  let pointerId = null;
  let start = null;
  const dialog = h('dialog', {className: 'image-annotation-dialog', 'aria-label': label('Edit image annotations')});
  const close = () => { if (dialog.open) dialog.close(); };
  const image = h('img', {className: 'image-annotation-image', src: safe.dataUrl, alt: safe.name || label('Image'), draggable: 'false'});
  const overlay = annotationSvg(annotations, image);
  const note = h('textarea', {className: 'se-textarea image-annotation-note-input', rows: 3, maxlength: '4000',
    'aria-label': label('Image note'), placeholder: label('Add an image note'), value: safe.note || ''});
  const count = h('span', {className: 'image-annotation-count', 'aria-live': 'polite'});
  const refresh = () => { drawInteractiveOverlay(overlay, annotations, draft, image); count.textContent = label('Annotation count', annotations.length + (draft ? 1 : 0)); };
  const undo = button(label('Undo'), () => { if (draft) draft = null; else annotations.pop(); refresh(); }, 'quiet');
  const clear = button(label('Clear annotations'), () => { annotations.splice(0); draft = null; refresh(); }, 'quiet');
  const editorStage = h('div', {className: 'image-annotation-editor-canvas', tabindex: '0', role: 'group',
    'aria-label': label('Image annotation canvas'), 'aria-description': label('Keyboard instructions'), title: label('Drag to circle an area')});
  const add = button(label('Add annotation'), () => {
    if (annotations.length < 50) { annotations.push({x: .5, y: .5, r: .1}); refresh(); }
    editorStage.focus();
  }, 'secondary');
  editorStage.append(image, overlay);
  image.addEventListener('load', () => { editorStage.style.setProperty('--image-ratio', image.naturalWidth / image.naturalHeight || 1); refresh(); });
  editorStage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || annotations.length >= 50 || pointerId !== null) return;
    const point = pointInStage(event, editorStage);
    if (!point) return;
    event.preventDefault(); pointerId = event.pointerId; start = point;
    draft = {x: point.x, y: point.y, r: .01}; editorStage.setPointerCapture(pointerId); editorStage.focus(); refresh();
  });
  editorStage.addEventListener('pointermove', event => {
    if (pointerId !== event.pointerId || !start) return;
    const point = pointInStage(event, editorStage); if (!point) return;
    const rect = editorStage.getBoundingClientRect();
    const radius = Math.hypot((point.x - start.x) * rect.width, (point.y - start.y) * rect.height) / Math.min(rect.width, rect.height);
    draft = {...draft, r: Math.max(.01, Math.min(.5, radius))}; refresh();
  });
  const finish = event => {
    if (pointerId !== event.pointerId) return;
    if (draft) annotations.push(normalizeCircle(draft));
    draft = null; start = null; pointerId = null; refresh();
    if (editorStage.hasPointerCapture(event.pointerId)) editorStage.releasePointerCapture(event.pointerId);
  };
  editorStage.addEventListener('pointerup', finish);
  editorStage.addEventListener('pointercancel', () => { draft = null; start = null; pointerId = null; refresh(); });
  editorStage.addEventListener('keydown', event => {
    if (draft || !annotations.length) return;
    const current = annotations.at(-1);
    const step = event.shiftKey ? .05 : .01;
    const deltas = {ArrowLeft: {x: current.x - step}, ArrowRight: {x: current.x + step}, ArrowUp: {y: current.y - step},
      ArrowDown: {y: current.y + step}, '+': {r: current.r + step}, '=': {r: current.r + step}, '-': {r: current.r - step}};
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); annotations.pop(); refresh(); }
    else if (deltas[event.key]) { event.preventDefault(); annotations[annotations.length - 1] = normalizeCircle({...current, ...deltas[event.key]}); refresh(); }
  });
  dialog.append(h('div', {className: 'image-annotation-dialog-layout'},
    h('header', {className: 'image-annotation-dialog-head'}, h('h2', {text: safe.name || label('Edit image annotations')}), button(label('Close'), close, 'quiet')),
    h('div', {className: 'image-annotation-dialog-body'}, editorStage,
      h('aside', {className: 'image-annotation-sidebar'}, count, h('p', {className: 'image-annotation-help', text: label('Drag to circle an area')}), add, field(label('Image note'), note), h('div', {className: 'image-annotation-tools'}, undo, clear))),
    h('footer', {className: 'image-annotation-dialog-foot'}, button(label('Cancel'), close, 'secondary'), button(label('Save annotations'), () => {
      const result = {...safe, annotations: normalizeAnnotations([...annotations, ...(draft ? [draft] : [])]), note: note.value};
      onSave?.(result); close();
    }, 'primary'))));
  dialog.addEventListener('close', () => {
    dialog.remove();
    const target = typeof returnFocus === 'function' ? returnFocus() : returnFocus;
    target?.focus?.({preventScroll: true});
  });
  document.body.append(dialog); dialog.showModal(); refresh();
  return {dialog, close, getAnnotations: () => annotations.map(circle => ({...circle}))};
}
