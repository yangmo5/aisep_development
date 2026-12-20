// Presentation only: every operation, value and permission remains DSL-bound.
const commandLabels = Object.freeze({
  'action.device.register': 'Register device',
  'action.review.first': 'First review',
  'action.review.second': 'Second review',
  'action.review.decide': 'Final decision',
  'action.evidence.change': 'Update evidence',
  'action.device.deliver': 'Deliver device',
});
const columnLabels = Object.freeze({deviceId: 'Device ID', batchId: 'Batch ID', evidenceRef: 'Evidence reference',
  reviewer1: 'First reviewer', reviewer2: 'Second reviewer', power1: 'Power', power2: 'Power', lcd1: 'LCD', lcd2: 'LCD',
  mech1: 'Mechanicals', mech2: 'Mechanicals', grade: 'Review grade', decisionGrade: 'Decision grade', finalGrade: 'Final grade', stage: 'Status'});

export function prototypeLabel(item) {
  const value = String(item?.name || item?.label || item?.id || '');
  // Human labels can include minus signs, ranges and YYYY-MM-DD. Only
  // split a bare field identifier, never punctuation inside a caption.
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value) || /^YYYY-MM(?:-DD)?$/i.test(value)) return value;
  const label = columnLabels[value] || value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return label.replace(/^[a-z]/, char => char.toUpperCase());
}

export function prototypeOperationLabel(operation) {
  return commandLabels[operation?.id] || (operation?.id === 'query.device.board' ? 'Devices' : prototypeLabel(operation));
}

export function prototypeApplicationTitle(title, data) {
  const value = String(title || data?.title || 'Business application');
  return /galaxy|yinhe/i.test(value) ? 'Galaxy' : value.replace(/\s*[—–]\s*.*$/, '');
}

export function prototypeListColumns(query) {
  const columns = Array.isArray(query?.columns) ? query.columns : [];
  if (query?.id !== 'query.device.board') return columns.slice(0, 6);
  const ids = ['deviceId', 'batchId', 'stage', 'finalGrade', 'reviewer1', 'reviewer2'];
  return ids.map(id => columns.find(column => column.id === id)).filter(Boolean);
}

export function prototypeRecordGroups(query) {
  const columns = Array.isArray(query?.columns) ? query.columns : [];
  if (query?.id !== 'query.device.board') return [{label: 'Details', columns}];
  const groups = [
    {label: 'Device', ids: ['deviceId', 'batchId', 'stage']},
    {label: 'Evidence', ids: ['evidenceRef']},
    {label: 'First review', ids: ['reviewer1', 'power1', 'lcd1', 'mech1']},
    {label: 'Second review', ids: ['reviewer2', 'power2', 'lcd2', 'mech2']},
    {label: 'Result', ids: ['grade', 'decisionGrade', 'finalGrade']},
  ];
  const result = groups.map(group => ({label: group.label, columns: group.ids.map(id => columns.find(column => column.id === id)).filter(Boolean)}))
    .filter(group => group.columns.length);
  const known = new Set(groups.flatMap(group => group.ids));
  const extra = columns.filter(column => !known.has(column.id));
  if (extra.length) result.push({label: 'Additional details', columns: extra});
  return result;
}

// Locators describe presentation context, not a new DSL entity or permission.
// Hashes are only lookup buckets: generic rows must also match the exact registered
// declared-field snapshot, and ambiguous matches are deliberately unavailable.
export function prototypeLocatorToken(value) {
  const text = String(value);
  let left = 2166136261, right = 3339675911;
  for (let index = 0; index < text.length; index++) {
    left = Math.imul(left ^ text.charCodeAt(index), 16777619);
    right = Math.imul(right ^ text.charCodeAt(index), 2246822519);
  }
  return (left >>> 0).toString(16).padStart(8, '0') + (right >>> 0).toString(16).padStart(8, '0');
}

export function prototypeTabToken(label) {
  const slug = String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 14).replace(/-$/, '') || 'tab';
  return `${slug}-${prototypeLocatorToken(label)}`;
}

export function createPrototypeRecordLocators() {
  const snapshots = new Map();
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    return value;
  };
  const snapshot = (query, row) => JSON.stringify((query.columns || []).map(column => [column.id,
    Object.hasOwn(row, column.id), canonical(row[column.id])]));
  const deviceKey = (query, row) => query.id === 'query.device.board' && (query.columns || []).some(column => column.id === 'deviceId')
    && (typeof row.deviceId === 'string' && row.deviceId.length || typeof row.deviceId === 'number' && Number.isFinite(row.deviceId))
    ? JSON.stringify(row.deviceId) : null;
  const encodeKey = key => [...key].map(character => character.split('').map(unit => unit.charCodeAt(0).toString(16).padStart(4, '0')).join('')).join('');
  const rowToken = (query, row) => {
    const key = deviceKey(query, row);
    const encoded = key === null ? '' : encodeKey(key);
    if (encoded && encoded.length <= 128) return `d-${encoded}`;
    const exact = snapshot(query, row);
    const token = `s-${prototypeLocatorToken(exact)}`;
    const registryKey = `${query.id}:${token}`;
    if (!snapshots.has(registryKey)) snapshots.set(registryKey, exact);
    else if (snapshots.get(registryKey) !== exact) snapshots.set(registryKey, null);
    return token;
  };
  return {
    page(query, row, tab) { return `detail.q-${prototypeLocatorToken(query.id)}.${rowToken(query, row)}.${prototypeTabToken(tab)}`; },
    resolve(pageId, queries, rowsForQuery) {
      const match = /^detail\.q-([a-f0-9]{16})\.(d-(?:[a-f0-9]{4}){1,32}|s-[a-f0-9]{16})\.([a-z0-9-]{1,14}-[a-f0-9]{16})$/.exec(pageId);
      if (!match) return null;
      const candidates = queries.filter(query => prototypeLocatorToken(query.id) === match[1]);
      if (candidates.length !== 1) return null;
      const query = candidates[0];
      const tabs = ['Overview', ...prototypeRecordGroups(query).filter(group => group.label !== 'Device').map(group => group.label)];
      const matchingTabs = tabs.filter(tab => prototypeTabToken(tab) === match[3]);
      if (matchingTabs.length !== 1) return null;
      let exact;
      if (match[2].startsWith('d-')) {
        try {
          exact = match[2].slice(2).match(/.{4}/g).map(unit => String.fromCharCode(parseInt(unit, 16))).join('');
          const parsed = JSON.parse(exact);
          if (!(typeof parsed === 'string' && parsed.length || typeof parsed === 'number' && Number.isFinite(parsed)) || JSON.stringify(parsed) !== exact) return null;
        } catch { return null; }
      } else {
        exact = snapshots.get(`${query.id}:${match[2]}`);
        if (typeof exact !== 'string') return null;
      }
      const rows = rowsForQuery(query);
      if (!rows) return {query, tab: matchingTabs[0], index: null};
      const indices = [];
      rows.forEach((row, index) => {
        const same = match[2].startsWith('d-') ? deviceKey(query, row) === exact : snapshot(query, row) === exact;
        if (same) indices.push(index);
      });
      return indices.length === 1 ? {query, tab: matchingTabs[0], index: indices[0]} : null;
    },
  };
}

export function prototypeElementReference({projectId, working, specificationHash, operation, pageId, elementId, label, kind = 'region'}) {
  const ref = {projectId, workingRevision: working.revision, workingHash: working.hash,
    ...(specificationHash ? {specificationHash} : {}),
    ...(operation ? {objectId: operation.id, objectKind: operation.kind === 'query' ? 'query' : 'action',
      [operation.kind === 'query' ? 'queryId' : 'actionId']: operation.id} : {}),
    quote: label,
    presentation: {pageId, elementId, label, kind}};
  return ref;
}

// Capture phase is essential: choosing a submit button must never submit its form.
export function createPrototypeSelection({root, resolve, onSelect, onChange}) {
  let active = false;
  let hovered = null;
  const clear = () => {
    if (hovered) delete hovered.dataset.feedbackHover;
    hovered = null;
  };
  const target = event => {
    let node = event.target;
    while (node && node !== root) {
      if (node.dataset?.prototypeElement) return node;
      node = node.parentElement;
    }
    return null;
  };
  const setActive = value => {
    active = Boolean(value);
    root.dataset.elementSelection = String(active);
    clear();
    onChange?.(active);
  };
  const pointer = event => {
    if (!active) return;
    const next = target(event);
    if (next === hovered) return;
    clear();
    hovered = next;
    if (hovered) hovered.dataset.feedbackHover = 'true';
  };
  const click = event => {
    if (!active) return;
    const node = target(event);
    if (!node) return;
    event.preventDefault();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
    const reference = resolve(node.dataset.prototypeElement);
    if (!reference) return;
    setActive(false);
    onSelect(reference);
  };
  const pointerdown = event => {
    if (!active || !target(event)) return;
    event.preventDefault();
    event.stopPropagation?.();
  };
  const keydown = event => {
    if(!active)return;
    if(event.key==='Enter'||event.key===' '){click(event);return;}
    if(event.key!=='Escape')return;
    event.preventDefault();
    event.stopPropagation?.();
    setActive(false);
  };
  root.addEventListener('pointerover', pointer, true);
  root.addEventListener('pointerdown', pointerdown, true);
  root.addEventListener('click', click, true);
  root.addEventListener('keydown', keydown, true);
  return {setActive, get active() { return active; }, destroy() {
    clear();
    for (const [name, handler] of [['pointerover', pointer], ['pointerdown', pointerdown], ['click', click], ['keydown', keydown]]) root.removeEventListener?.(name, handler, true);
    delete root.dataset.elementSelection;
  }};
}
