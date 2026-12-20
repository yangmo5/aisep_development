const labels = {added: '＋ Added', modified: '≈ Modified', removed: '− Removed'};
export const objectKindLabel = {source: 'Source', role: 'Role', term: 'Term', goal: 'Goal', entity: 'Entity', field: 'Field', action: 'Command',
  inputField: 'Input fields', query: 'Query', constraint: 'Constraint', quality: 'Quality', acceptance: 'Acceptance', scenario: 'Scenario',
  capability: 'Capability', hole: 'Open questions', decision: 'Business decision', fragment: 'Alternative fragment', selection: 'Provisional selection', obligation: 'Obligation',
  observer: 'Observation', knowledge: 'Engineering knowledge', binding: 'Presentation binding'};

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
function button(text, action, options = {}) {
  const el = node('button', `rdl-button${options.primary ? ' primary' : ''}`, text);
  el.type = 'button';
  el.disabled = options.disabled ?? false;
  if (options.pressed !== undefined) el.setAttribute('aria-pressed', String(options.pressed));
  el.addEventListener('click', action);
  return el;
}
const escapePointer = value => String(value).replaceAll('~', '~0').replaceAll('/', '~1');
function jsonLines(value, current = '', depth = 0, prefix = '', suffix = '') {
  const pad = '  '.repeat(depth);
  if (value == null || typeof value !== 'object') return [{path: current, text: `${pad}${prefix}${JSON.stringify(value)}${suffix}`}];
  const array = Array.isArray(value);
  const open = array ? '[' : '{';
  const close = array ? ']' : '}';
  const entries = Object.entries(value);
  if (!entries.length) return [{path: current, text: `${pad}${prefix}${open}${close}${suffix}`}];
  const children = entries.flatMap(([key, child], index) => jsonLines(child, `${current}/${escapePointer(key)}`, depth + 1,
    array ? '' : `${JSON.stringify(key)}: `, index < entries.length - 1 ? ',' : ''));
  return [{path: current, text: `${pad}${prefix}${open}`}, ...children, {path: null, text: `${pad}${close}${suffix}`}];
}

export function renderJson(value, paths = []) {
  const box = node('pre', 'rdl-json');
  box.tabIndex = 0;
  box.setAttribute('aria-label', 'Raw JSON');
  for (const line of jsonLines(value)) {
    const selected = line.path !== null && paths.some(path => line.path === path || (path !== '/' && line.path.startsWith(`${path}/`)));
    const span = node('span', selected ? 'rdl-json-line changed' : 'rdl-json-line', line.text);
    if (line.path !== null) span.dataset.pointer = line.path;
    box.append(span);
  }
  return box;
}
function diffSide(value, label, location, paths, onFull, side, onReference, unit) {
  const box = node('section', 'rdl-side');
  const head = node('div', 'rdl-side-head');
  head.append(node('strong', '', label));
  if (onFull && location) head.append(button('Context', () => onFull(side, location, unit)));
  if (onReference && location) head.append(button('Reference', () => onReference(unit, side, document.getSelection()?.toString() ?? '')));
  box.append(head);
  if (location) {
    const info = node('code', 'rdl-pointer', `${location.document}${location.path}`);
    info.title = location.hash;
    box.append(info);
  }
  box.append(value == null ? node('div', 'rdl-absent', 'This object is absent in this version.') : renderJson(value, paths));
  return box;
}
function valueAt(value, path) {
  if (!path || path === '/') return value;
  return path.slice(1).split('/').reduce((object, key) => object?.[key.replaceAll('~1', '/').replaceAll('~0', '~')], value);
}
function excerpt(value) {
  if (value === undefined) return 'None';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 145 ? `${text.slice(0, 143)}…` : text;
}
function business(unit, path) {
  const section = node('div', 'rdl-business');
  if (unit.status !== 'modified') {
    section.append(node('p', '', `${unit.status === 'added' ? 'Added' : 'Removed'} ${objectKindLabel[unit.kind] ?? unit.kindLabel ?? 'Object'} "${unit.label || unit.id}". Open Raw JSON to inspect its full content.`));
  } else if (unit.kind === 'selection') {
    section.append(node('p', '', `Selection changed from "${unit.before?.value ?? 'None'}" to "${unit.after?.value ?? 'None'}". Check the alternative fragment definitions in the DSL.`));
  } else {
    const list = node('dl', 'rdl-business-values');
    list.append(node('dt', '', 'Previous value'), node('dd', '', excerpt(valueAt(unit.before, path))),
      node('dt', '', 'New value'), node('dd', '', excerpt(valueAt(unit.after, path))));
    section.append(list);
  }
  return section;
}

export function renderDslReview(root, {change, title = 'DSL changes', state = {}, onState = () => {}, onFull = null,
  onRelated = null, onReference = null, onCompare = null, onAdopt = null, onDiscard = null, onClose = null,
  onExpand = null, onLocate = null, pending = false, summary = '', emptyText = 'No DSL changes in this turn.'} = {}) {
  root.classList.add('rdl-review');
  const set = next => onState({...state, ...next});
  const sources = change?.sources ?? [];
  const sourceId = state.sourceId === 'all' ? 'all' : sources.some(source => source.id === state.sourceId) ? state.sourceId : (sources.at(-1)?.id ?? 'all');
  const all = change?.units ?? [];
  const units = sourceId === 'all' ? all : all.filter(unit => unit.focusIds?.includes(sourceId));
  const position = Math.max(0, units.findIndex(unit => unit.key === state.key));
  const unit = units[position];
  const mode = state.mode === 'json' ? 'json' : 'business';
  const path = unit?.paths.includes(state.path) ? state.path : unit?.paths[0];
  const focus = (key, attributes = {}) => set({key, path: null, ...attributes});
  const bar = node('div', 'rdl-review-bar');
  const heading = node('strong', 'rdl-review-heading', title);
  heading.append(node('span', 'rdl-review-count', ` · ${all.length} items`));
  bar.append(heading);
  const nav = node('div', 'rdl-review-nav');
  if (units.length) {
    nav.append(button('Previous', () => focus(units[position - 1]?.key), {disabled: position === 0}),
      node('span', 'rdl-counter', `${position + 1} / ${units.length}`),
      button('Next', () => focus(units[position + 1]?.key), {disabled: position >= units.length - 1}));
  }
  bar.append(nav);
  const tools = node('div', 'rdl-review-tools');
  if (units.length) tools.append(button('Business description', () => set({mode: 'business'}), {pressed: mode === 'business'}),
    button('Raw JSON', () => set({mode: 'json'}), {pressed: mode === 'json'}));
  if (onCompare) tools.append(button('Compare prototype', onCompare));
  if (onAdopt) tools.append(button('Adopt changes', onAdopt, {primary: true, disabled: pending}));
  if (onExpand) tools.append(button(state.expanded ? 'Collapse to drawer' : 'Expand', onExpand));
  if (onClose) tools.append(button('Collapse', onClose));
  bar.append(tools);
  const body = node('div', 'rdl-review-body');
  if (summary) body.append(node('p', 'rdl-summary', summary));
  if (sources.length) {
    const sourceRow = node('div', 'rdl-focus');
    sourceRow.append(button('All changes', () => focus(null, {sourceId: 'all'}), {pressed: sourceId === 'all'}));
    for (const [index, source] of sources.entries()) {
      const pick = button(sources.length === 1 ? 'This requirement' : `Requirement ${index + 1}`, () => focus(null, {sourceId: source.id}), {pressed: sourceId === source.id});
      pick.title = source.text;
      sourceRow.append(pick);
    }
    const selected = sources.find(source => source.id === sourceId);
    if (selected) sourceRow.append(node('span', 'rdl-source-quote', selected.text));
    body.append(sourceRow);
  }
  if (!unit) body.append(node('p', 'rdl-absent', all.length ? 'This source has no separate change unit. Open all changes.' : emptyText));
  else {
    const titleRow = node('div', 'rdl-unit-heading');
    titleRow.append(node('span', `rdl-status ${unit.status}`, labels[unit.status] ?? unit.status),
      node('span', 'rdl-kind', objectKindLabel[unit.kind] ?? unit.kindLabel ?? unit.kind),
      node('strong', '', unit.label || unit.id), node('code', 'rdl-object-id', unit.id));
    if (unit.parentId) titleRow.append(node('span', 'rdl-kind', `Parent object ${unit.parentId}`));
    if (onLocate && unit.status !== 'removed') titleRow.append(button('Show in graph', () => onLocate(unit)));
    body.append(titleRow);
    const select = node('select', 'rdl-unit-select');
    select.setAttribute('aria-label', 'DSL changed object');
    for (const item of units) {
      const option = node('option', '', `${labels[item.status]} · ${item.label || item.id} · ${item.id}`);
      option.value = item.key;
      select.append(option);
    }
    select.value = unit.key;
    select.addEventListener('change', () => focus(select.value));
    body.append(select);
    if (unit.paths.length && unit.status === 'modified') {
      const paths = node('div', 'rdl-paths');
      for (const pointer of unit.paths) paths.append(button(pointer, () => set({path: pointer, mode: 'json'}), {pressed: pointer === path}));
      body.append(paths);
    }
    if (mode === 'json') {
      const split = node('div', 'rdl-split');
      split.append(diffSide(unit.before, 'Previous snapshot', unit.from, [path], onFull, 'before', onReference, unit),
        diffSide(unit.after, 'Candidate snapshot', unit.to, [path], onFull, 'after', onReference, unit));
      body.append(split);
      if (path && path !== '/') requestAnimationFrame(() => {
        for (const box of split.querySelectorAll('pre')) {
          const lines = Array.from(box.children);
          const ancestors = path.split('/').slice(1);
          let line = lines.find(item => item.dataset.pointer === path);
          while (!line && ancestors.length > 1) {
            ancestors.pop();
            const parent = '/' + ancestors.join('/');
            line = lines.find(item => item.dataset.pointer === parent);
          }
          if (line) box.scrollTop = Math.max(0, line.offsetTop - 36);
        }
      });
    } else body.append(business(unit, path));
    const evidence = unit.evidence ?? [];
    if (evidence.length || unit.related?.length || unit.sourceRefs?.length) {
      const toggle = node('details', 'rdl-context');
      toggle.append(node('summary', '', 'Sources, related operations and checks'));
      for (const source of evidence) toggle.append(node('p', '', `${({user_stated: 'Original user statement', illustrative_policy: 'AI proposal', knowledge: 'Engineering knowledge'})[source.kind] ?? source.kind} · ${source.text}`));
      if (!evidence.length && unit.sourceRefs?.length) toggle.append(node('p', '', unit.sourceRefs.join(' / ')));
      for (const linked of unit.related ?? []) {
        const text = `${linked.changed ? 'Changed in this turn' : 'Related impact'} · ${linked.name}`;
        toggle.append(onRelated ? button(text, () => onRelated(linked)) : node('p', '', text));
      }
      body.append(toggle);
    }
  }
  if (onDiscard) body.append(button('Discard candidate', onDiscard, {disabled: pending}));
  const active = document.activeElement;
  const activeRow = ['.rdl-review-nav', '.rdl-review-tools', '.rdl-focus', '.rdl-paths', '.rdl-unit-select']
    .find(selector => root.contains(active) && active.closest(selector));
  const activeLabel = active?.textContent;
  root.replaceChildren(bar, body);
  if (activeRow) {
    const controls = Array.from(root.querySelectorAll(activeRow + ' button:enabled'));
    const sameControl = controls.find(button => button.textContent === activeLabel);
    (sameControl ?? controls[0] ?? root.querySelector('.rdl-unit-select'))?.focus({preventScroll: true});
  }
}
