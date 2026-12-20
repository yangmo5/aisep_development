const NODE_TYPES = {
  model: 'Business model', source: 'Requirement source', goal: 'Business goal', term: 'Term', role: 'Role',
  entity: 'Entity', field: 'Field', action: 'Command', 'input-field': 'Command input',
  constraint: 'Business rule', quality: 'Quality requirement', question: 'Open question', acceptance: 'Acceptance criterion',
  'model-scenario': 'Business scenario', 'model-scenario-step': 'Scenario step', 'query-module': 'Query module',
  query: 'Query', 'query-input-field': 'Query input', 'semantic-plan': 'Semantic plan', scenario: 'Business scenario',
  'scenario-step': 'Scenario step', 'presentation-binding': 'Prototype binding', 'quality-measurement': 'Quality measurement',
  'obligation-ledger': 'Requirement obligations', obligation: 'Requirement obligation', interpretation: 'Requirement interpretation',
  'source-relation': 'Source relation', capability: 'Capability', 'capability-version': 'Capability version',
  knowledge: 'Knowledge module', 'knowledge-module': 'Knowledge module', 'knowledge-version': 'Knowledge version',
};
const EDGE_TYPES = {
  reads: 'Reads', writes: 'Writes', typeUses: 'Type reference', calls: 'Calls',
  sourceBasis: 'Source evidence', projects: 'Query projection', binds: 'Binds',
};
const MAX_NODES = 24;
const MAX_RELATIONS = 48;
const EVIDENCE_PAGE_SIZE = 8;
const MAX_RESULTS = 12;
const SVG = 'http://www.w3.org/2000/svg';
const format = new Intl.NumberFormat('en');
let chartCount = 0;

const text = value => typeof value === 'string' ? value.trim() : '';
const typeLabel = (labels, kind) => Object.hasOwn(labels, kind) ? labels[kind] : text(kind) || 'Unspecified type';
const nodeType = node => typeLabel(NODE_TYPES, node.kind);
const edgeType = edge => typeLabel(EDGE_TYPES, edge.kind);
const edgeId = edge => text(edge.id) ? edge.id : JSON.stringify([edge.kind, edge.from, edge.to, edge.path ?? '']);
const relationKey = edge => JSON.stringify([edge.kind, edge.from, edge.to]);
const evidenceCount = relations => relations.reduce((count, relation) => count + relation.evidence.length, 0);
const selectionId = selection => typeof selection === 'string' ? selection : selection?.objectId ?? selection?.id;

function readIndex(index) {
  const available = index?.invalid !== true && Array.isArray(index?.nodes) && Array.isArray(index.edges);
  const nodes = new Map();
  const outgoing = new Map();
  const incoming = new Map();
  const relations = new Map();
  const nodeKinds = new Set();
  const edgeKinds = new Set();
  const ordinals = new Map();
  let broken = 0;
  for (const node of available ? index.nodes : []) {
    if (!text(node?.id) || nodes.has(node.id)) continue;
    const ordinal = (ordinals.get(node.kind) ?? 0) + 1;
    ordinals.set(node.kind, ordinal);
    const label = text(node.label) || text(node.name) || text(node.title) || `${nodeType(node)} ${ordinal}`;
    nodes.set(node.id, {node, label, search: `${label} ${nodeType(node)} ${node.id}`.toLocaleLowerCase()});
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
    nodeKinds.add(node.kind);
  }
  for (const edge of available ? index.edges : []) {
    if (!nodes.has(edge?.from) || !nodes.has(edge?.to)) {
      broken += 1;
      continue;
    }
    const key = relationKey(edge);
    let relation = relations.get(key);
    if (!relation) {
      relation = {key, kind: edge.kind, from: edge.from, to: edge.to, evidence: []};
      relations.set(key, relation);
      outgoing.get(edge.from).push(relation);
      incoming.get(edge.to).push(relation);
      edgeKinds.add(edge.kind);
    }
    relation.evidence.push(edge);
  }
  const ids = [...nodes.keys()];
  const hasKind = (id, kinds) => kinds.includes(nodes.get(id).node.kind);
  const connected = id => outgoing.get(id).length || incoming.get(id).length;
  const fallback = ids.find(id => hasKind(id, ['capability', 'capability-version']))
    ?? ids.find(id => hasKind(id, ['action', 'query']) && connected(id))
    ?? ids.find(connected) ?? ids[0];
  return {available, nodes, outgoing, incoming, nodeKinds, edgeKinds, broken, fallback,
    relationCount: relations.size, evidenceCount: available ? index.edges.length : 0};
}

function localView(graph, focus, {hops, direction, nodeKind, edgeKind}) {
  const depth = new Map([[focus, 0]]);
  const tree = new Set();
  const related = new Set();
  let limited = false;
  // Reading a Map during iteration visits newly appended IDs breadth-first. Each
  // object is visited once, even when the stored relations contain cycles.
  for (const [id, hop] of depth) {
    if (hop >= hops) break;
    const directions = [];
    if (direction !== 'reverse') directions.push([graph.outgoing.get(id), 'to']);
    if (direction !== 'forward') directions.push([graph.incoming.get(id), 'from']);
    for (const [adjacent, endpoint] of directions) {
      for (const relation of adjacent) {
        const next = relation[endpoint];
        if (edgeKind && relation.kind !== edgeKind) continue;
        if (next !== focus && nodeKind && graph.nodes.get(next).node.kind !== nodeKind) continue;
        if (!depth.has(next)) {
          if (depth.size === MAX_NODES) {
            limited = true;
            continue;
          }
          depth.set(next, hop + 1);
          tree.add(relation);
        } else if (related.size < MAX_RELATIONS) {
          if (!tree.has(relation)) related.add(relation);
        } else if (!tree.has(relation) && !related.has(relation)) {
          limited = true;
        }
      }
    }
  }
  const candidates = [...tree, ...related];
  return {depth, relations: candidates.slice(0, MAX_RELATIONS), limited: limited || candidates.length > MAX_RELATIONS};
}

function element(doc, tag, attrs = {}, ...children) {
  const node = doc.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

function svgElement(doc, tag, attrs) {
  const node = doc.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function edgeCurve(from, to, offset) {
  const fromY = from.y + 28 + offset;
  const toY = to.y + 28 - offset;
  if (from === to) {
    const x = from.x + from.width;
    const bend = x + 32 + Math.abs(offset);
    return `M ${x} ${fromY - 10} C ${bend} ${fromY - 32}, ${bend} ${toY + 32}, ${x + 3} ${toY + 10}`;
  }
  if (from.x === to.x) {
    const x = from.x + from.width;
    const bend = x + 38 + offset;
    return `M ${x} ${fromY} C ${bend} ${fromY}, ${bend} ${toY}, ${x + 3} ${toY}`;
  }
  const sign = Math.sign(to.x - from.x);
  const start = sign > 0 ? from.x + from.width : from.x;
  const end = (sign > 0 ? to.x : to.x + to.width) - sign * 3;
  const bend = (start + end) / 2;
  return `M ${start} ${fromY} C ${bend} ${fromY}, ${bend} ${toY}, ${end} ${toY}`;
}

function edgeBasis(edge, target) {
  switch (edge.kind) {
    case 'reads': return edge.slot === 'allowedRoles' ? `Access condition references ${target}.` : `Rule or expression reads ${target}.`;
    case 'writes': return `Command effect updates ${target}.`;
    case 'projects': return `Query result reads ${target}.`;
    case 'sourceBasis': return `Requirement contract references source ${target}.`;
    case 'typeUses': return `Type or entity declaration references ${target}.`;
    case 'calls': return `Step calls ${target}.`;
    case 'binds': return `Contract explicitly binds ${target}.`;
    default: return text(edge.reason) || 'The index records this typed relation.';
  }
}

export function mountRequirementDependencies({root, index, selection, onInspect, title = 'Requirement dependencies'}) {
  const doc = root.ownerDocument;
  const el = (tag, attrs, ...children) => element(doc, tag, attrs, ...children);
  const panel = el('section', {class: 'req-deps', 'aria-label': title});
  root.append(panel);
  const settings = {hops: 1, direction: 'both', nodeKind: '', edgeKind: ''};
  const marker = `req-deps-arrow-${++chartCount}`;
  let graph = readIndex(index);
  let externalFocus = selectionId(selection);
  let focus = graph.nodes.has(externalFocus) ? externalFocus : graph.fallback;
  let picked = {kind: 'node', id: focus};
  let detached = false;
  let searchInput, searchResults, display, detail, scope;
  let options = [];

  function button(label, click, attrs = {}) {
    const control = el('button', {type: 'button', ...attrs}, label);
    control.addEventListener('click', click);
    return control;
  }

  function select(label, items, value, change) {
    const control = el('select', {}, ...items.map(([id, name]) => el('option', {value: id}, name)));
    control.value = value;
    control.addEventListener('change', () => change(control.value));
    return el('label', {class: 'req-deps-field'}, el('span', {}, label), control);
  }

  const nodeName = id => graph.nodes.get(id).label;
  const labelLine = relation => `${nodeName(relation.from)} → ${nodeName(relation.to)}`;
  const relationItem = relation => ({kind: 'relation', id: relation.key, relation});
  const fact = (label, value) => value ? [el('p', {}, el('strong', {}, `${label} `), String(value))] : [];
  const inspect = payload => typeof onInspect === 'function'
    ? [button('Open in workspace', () => onInspect(payload))] : [];

  function evidenceFacts(edge) {
    return [
      ['Original edge ID', edgeId(edge)], ['Original evidence', edge.reason], ['Reference path', edge.path],
      ['Consumer path', edge.fromPath], ['Dependency path', edge.toPath], ['Consumer ID', edge.from],
      ['Dependency ID', edge.to], ['Field ID', edge.fieldId], ['Reference location', edge.slot],
      ['Relation type', edge.kind], ['Relation version', edge.version], ['Source path', edge.sourcePath],
    ];
  }

  function factList(entries) {
    const rows = entries.filter(([, value]) => value !== undefined && value !== null && value !== '');
    return el('dl', {}, ...rows.flatMap(([label, value]) => [el('dt', {}, label), el('dd', {}, String(value))]));
  }

  function renderEvidence(evidence) {
    const count = evidence.length;
    const disclosure = el('details', {class: 'req-deps-evidence'},
      el('summary', {}, `Reference locations (${format.format(count)} evidence records)`));
    const list = el('ol', {'aria-label': 'Original reference locations', class: 'req-deps-references'});
    const selection = el('div', {class: 'req-deps-reference-detail'});
    const paging = el('p', {role: 'status', 'aria-label': 'Reference range'});
    let start = 0;
    let selected = null;
    const previous = button('Previous', () => turnPage(-EVIDENCE_PAGE_SIZE));
    const next = button('Next', () => turnPage(EVIDENCE_PAGE_SIZE));
    disclosure.append(paging, list,
      el('div', {class: 'req-deps-actions req-deps-reference-pages'}, previous, next), selection);

    function renderPage() {
      const end = Math.min(start + EVIDENCE_PAGE_SIZE, count);
      paging.textContent = `Showing ${format.format(start + 1)}–${format.format(end)} of ${format.format(count)}.`;
      previous.disabled = start === 0;
      next.disabled = end === count;
      list.replaceChildren(...evidence.slice(start, end).map((edge, i) => {
        const position = start + i;
        const control = button(text(edge.path) || `Reference ${position + 1} (no path)`, () => {
          selected = position;
          for (const item of list.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === control));
          const heading = el('h5', {tabindex: '-1'}, `Reference ${format.format(position + 1)} details`);
          selection.replaceChildren(heading, factList(evidenceFacts(edge)),
            el('div', {class: 'req-deps-actions'}, ...inspect({kind: 'edge', id: edgeId(edge), edge})));
          heading.focus();
        }, {'aria-pressed': String(selected === position)});
        return el('li', {}, control);
      }));
    }

    function turnPage(offset) {
      start += offset;
      renderPage();
      const focused = doc.activeElement;
      if (focused === doc.body || focused.disabled) list.querySelector('button')?.focus();
    }

    disclosure.addEventListener('toggle', () => {
      if (disclosure.open && !list.firstChild) renderPage();
    });
    return disclosure;
  }

  function choose(item, focusDetail = false) {
    picked = item;
    for (const [candidate, control] of options) {
      const active = candidate.kind === item.kind && candidate.id === item.id;
      if (control.tagName === 'BUTTON') control.setAttribute('aria-pressed', String(active));
      control.classList.toggle('is-picked', active);
    }
    renderDetail();
    if (focusDetail) detail.querySelector('h3').focus();
  }

  function setFocus(id) {
    focus = id;
    picked = {kind: 'node', id};
    searchInput.value = '';
    renderSearch();
    renderView();
    searchInput.focus();
  }

  function renderSearch() {
    const term = searchInput.value.trim().toLocaleLowerCase();
    searchResults.replaceChildren();
    if (!term) return;
    const matches = [];
    let total = 0;
    for (const entry of graph.nodes.values()) {
      if (!entry.search.includes(term)) continue;
      total += 1;
      if (entry.node.id.toLocaleLowerCase() === term) matches.unshift(entry);
      else if (matches.length < MAX_RESULTS) matches.push(entry);
    }
    searchResults.append(el('p', {role: 'status', 'aria-label': 'Search results', class: 'req-deps-muted'},
      total ? `${format.format(total)} matching objects${total > MAX_RESULTS ? `; showing the first ${MAX_RESULTS}` : ''}.` : 'No matching objects.'));
    if (total) searchResults.append(el('ul', {class: 'req-deps-search-list', 'aria-label': 'Focus search results'},
      ...matches.slice(0, MAX_RESULTS).map(({node, label}) => el('li', {},
        button(`${nodeType(node)} ${label}`, () => setFocus(node.id))))));
  }

  function renderDetail() {
    const technical = entries => {
      return [el('details', {class: 'req-deps-technical'}, el('summary', {}, 'Technical details'), factList(entries))];
    };
    const heading = el('h3', {tabindex: -1}, 'Dependency details');
    if (picked.kind === 'relation') {
      const {relation} = picked;
      const {evidence, from, to} = relation;
      const [edge] = evidence;
      const grouped = evidence.length > 1;
      const basis = grouped ? `${format.format(evidence.length)} evidence records share this consumer, dependency and relation type.`
        : edgeBasis(edge, nodeName(to));
      detail.replaceChildren(heading, el('span', {class: 'req-deps-type'}, edgeType(relation)),
        el('h4', {}, labelLine(relation)), el('p', {class: 'req-deps-muted'}, 'Consumer → dependency'),
        ...fact('Evidence', basis),
        ...fact('Consumer version', graph.nodes.get(from).node.version),
        ...fact('Dependency version', graph.nodes.get(to).node.version),
        ...(grouped ? [renderEvidence(evidence)] : [
          ...fact('Relation version', edge.version), ...fact('Source path', edge.sourcePath),
          ...technical(evidenceFacts(edge)),
          el('div', {class: 'req-deps-actions'}, ...inspect({kind: 'edge', id: edgeId(edge), edge})),
        ]));
      return;
    }
    const {id} = picked;
    const {node, label} = graph.nodes.get(id);
    const outgoing = graph.outgoing.get(id);
    const incoming = graph.incoming.get(id);
    const cites = outgoing.filter(relation => relation.kind === 'sourceBasis').map(relation => relation.to);
    const counts = relations => `${format.format(relations.length)} grouped relations (${format.format(evidenceCount(relations))} evidence records)`;
    detail.replaceChildren(heading, el('span', {class: 'req-deps-type'}, nodeType(node)), el('h4', {}, label),
      el('p', {class: 'req-deps-muted'}, `Direct dependencies: ${counts(outgoing)}. Reverse impact: ${counts(incoming)}.`),
      ...fact('Version', node.version), ...fact('Source path', node.sourcePath),
      ...(cites.length ? [el('h5', {}, 'Source evidence'), el('ul', {class: 'req-deps-citations'},
        ...cites.slice(0, 3).map(target => el('li', {}, button(nodeName(target), () => choose({kind: 'node', id: target}))))),
        ...fact('Additional sources', cites.length > 3 ? `${format.format(cites.length - 3)} more; change focus or relation type to inspect.` : '')] : []),
      ...technical([['Object ID', node.id], ['Specification path', node.path], ['Module', node.module],
        ['Object type', node.kind], ['Content hash', node.contentHash], ['Semantic hash', node.semanticHash]]),
      el('div', {class: 'req-deps-actions'}, ...inspect({kind: 'node', id, node}),
        ...(id !== focus ? [button('Center on object', () => setFocus(id))] : [])));
  }

  function drawChart({depth, relations}) {
    const positions = new Map();
    const columns = [0, 0, 0];
    const columnCount = Math.max(...depth.values()) + 1;
    const colWidth = 244;
    const cardWidth = 176;
    const spacing = 72;
    const width = columnCount * colWidth + 10;
    const height = Math.max(104, ...[1, 2].map(hop => [...depth.values()].filter(value => value === hop).length * spacing + 14));
    const minWidth = 160 * columnCount;
    const canvas = el('div', {class: 'req-deps-canvas',
      style: `--chart-width:${width}px; --chart-height:${height}px; --chart-min-width:${minWidth}px`});
    const svg = svgElement(doc, 'svg', {class: 'req-deps-arrows', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none'});
    const defs = svgElement(doc, 'defs', {});
    const arrow = svgElement(doc, 'marker', {id: marker, viewBox: '0 0 8 8', refX: 8, refY: 4,
      markerWidth: 8, markerHeight: 8, orient: 'auto', markerUnits: 'userSpaceOnUse'});
    arrow.append(svgElement(doc, 'path', {d: 'M0 0 L8 4 L0 8 Z', fill: 'context-stroke'}));
    defs.append(arrow);
    svg.append(defs);
    canvas.append(svg);
    for (const [id, hop] of depth) {
      const {node, label} = graph.nodes.get(id);
      const x = 18 + hop * colWidth;
      const y = hop === 0 ? Math.min(Math.floor((height - 56) / 2), 90) : 16 + columns[hop]++ * spacing;
      positions.set(id, {x, y, width: cardWidth});
      const item = {kind: 'node', id};
      const card = el('div', {class: 'req-deps-card', style: `left:${x / width * 100}%; top:${y}px; width:${cardWidth / width * 100}%`},
        el('span', {class: 'req-deps-type'}, `${id === focus ? 'Current focus · ' : ''}${nodeType(node)}`),
        el('strong', {}, label));
      card.addEventListener('click', () => choose(item));
      options.push([item, card]);
      canvas.append(card);
    }
    const lanes = new Map();
    for (const relation of relations) {
      const pair = JSON.stringify([relation.from, relation.to].sort());
      const lane = lanes.get(pair) ?? 0;
      lanes.set(pair, lane + 1);
      const offset = (lane % 2 ? 1 : -1) * Math.min(20, Math.ceil(lane / 2) * 5);
      const item = relationItem(relation);
      const path = svgElement(doc, 'path', {d: edgeCurve(positions.get(relation.from), positions.get(relation.to), offset),
        class: 'req-deps-edge', 'marker-end': `url(#${marker})`, 'data-dependency-edge': ''});
      path.addEventListener('click', () => choose(item));
      options.push([item, path]);
      svg.append(path);
    }
    return el('div', {class: 'req-deps-chart', 'aria-hidden': 'true'}, canvas);
  }

  function list(name, entries, empty) {
    return el('section', {class: 'req-deps-list'}, el('h4', {}, name),
      ...(entries.length ? [el('ul', {'aria-label': name}, ...entries.map(([item, label, type]) => {
        const control = button('', () => choose(item, true));
        control.append(el('span', {class: 'req-deps-type'}, type), el('span', {}, label));
        options.push([item, control]);
        return el('li', {}, control);
      }))] : [el('p', {class: 'req-deps-muted'}, empty)]));
  }

  function renderView() {
    const view = localView(graph, focus, settings);
    const shownNodes = view.depth.size;
    const shownRelations = view.relations.length;
    const shownEvidence = evidenceCount(view.relations);
    const hiddenNodes = graph.nodes.size - shownNodes;
    const hiddenRelations = graph.relationCount - shownRelations;
    const hiddenEvidence = graph.evidenceCount - graph.broken - shownEvidence;
    const count = value => format.format(value);
    const hidden = hiddenNodes || hiddenRelations
      ? `Outside view: ${count(hiddenNodes)} nodes, ${count(hiddenRelations)} grouped relations, ${count(hiddenEvidence)} evidence records.` : '';
    const broken = graph.broken ? `${count(graph.broken)} edges have missing endpoints.` : '';
    scope.replaceChildren(el('strong', {}, `Showing ${count(shownNodes)} / ${count(graph.nodes.size)} nodes, ${count(shownRelations)} / ${count(graph.relationCount)} grouped relations, ${count(shownEvidence)} / ${count(graph.evidenceCount)} evidence records.`),
      el('span', {class: 'req-deps-muted'}, `${hidden}${broken}${view.limited ? `View limit reached (${MAX_NODES} nodes, ${MAX_RELATIONS} grouped relations).` : ''}`));
    options = [];
    const nodes = [...view.depth].map(([id, hop]) => [{kind: 'node', id}, nodeName(id),
      `${nodeType(graph.nodes.get(id).node)} · ${hop ? `${hop} hops` : 'Current focus'}`]);
    const relations = view.relations.map(relation => {
      const total = relation.evidence.length;
      const type = `${edgeType(relation)}${total > 1 ? ` · ${format.format(total)} evidence records` : ''}`;
      return [relationItem(relation), labelLine(relation), type];
    });
    display.replaceChildren(drawChart(view), el('div', {class: 'req-deps-lists'}, list('Visible nodes', nodes),
      list('Visible relations', relations, 'No relations match the current direction and filters.')));
    const selected = options.find(([item]) => item.id === picked.id && item.kind === picked.kind)?.[0];
    choose(selected ?? {kind: 'node', id: focus});
  }

  function renderPanel() {
    const heading = el('h2', {}, title);
    if (!focus) {
      panel.replaceChildren(heading, el('p', {class: 'req-deps-empty'},
        graph.available ? 'The current specification has no dependency nodes.' : 'No dependency index is available.'));
      return;
    }
    searchInput = el('input', {type: 'search', placeholder: 'Business name, type or object ID', autocomplete: 'off'});
    searchInput.addEventListener('input', renderSearch);
    searchInput.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' && searchResults.querySelector('button')) {
        event.preventDefault();
        searchResults.querySelector('button').focus();
      }
      if (event.key === 'Escape') {
        searchInput.value = '';
        renderSearch();
      }
    });
    searchResults = el('div', {class: 'req-deps-search-results'});
    const filters = el('div', {class: 'req-deps-filters'},
      select('Direction', [['both','All relations'], ['forward','Dependencies'], ['reverse','Impact']], settings.direction,
        value => { settings.direction = value; renderView(); }),
      select('Depth', [['1','1 hop'], ['2','2 hops']], settings.hops,
        value => { settings.hops = Number(value); renderView(); }),
      select('Node type', [['', 'All node types'], ...[...graph.nodeKinds].map(kind => [kind, typeLabel(NODE_TYPES, kind)])], settings.nodeKind,
        value => { settings.nodeKind = value; renderView(); }),
      select('Relation type', [['', 'All relation types'], ...[...graph.edgeKinds].map(kind => [kind, typeLabel(EDGE_TYPES, kind)])], settings.edgeKind,
        value => { settings.edgeKind = value; renderView(); }));
    scope = el('p', {role: 'status', 'aria-label': 'Visible scope', class: 'req-deps-scope'});
    detail = el('section', {class: 'req-deps-detail', 'aria-label': 'Dependency details'});
    display = el('div', {class: 'req-deps-display'});
    panel.replaceChildren(heading, el('label', {class: 'req-deps-field req-deps-search'}, el('span', {}, 'Find focus'), searchInput),
      searchResults, filters, scope, el('p', {class: 'req-deps-legend'}, 'Arrows point from consumers to dependencies.'),
      el('div', {class: 'req-deps-layout'}, display, detail));
    renderView();
  }

  renderPanel();
  return {
    update(next = {}) {
      if (detached) return;
      if (Object.hasOwn(next, 'index') && next.index !== index) {
        index = next.index;
        graph = readIndex(index);
        if (!graph.nodeKinds.has(settings.nodeKind)) settings.nodeKind = '';
        if (!graph.edgeKinds.has(settings.edgeKind)) settings.edgeKind = '';
      }
      if (Object.hasOwn(next, 'selection')) {
        externalFocus = selectionId(next.selection);
        focus = graph.nodes.has(externalFocus) ? externalFocus : graph.fallback;
        picked = {kind: 'node', id: focus};
      } else if (!graph.nodes.has(focus)) {
        focus = graph.nodes.has(externalFocus) ? externalFocus : graph.fallback;
        picked = {kind: 'node', id: focus};
      }
      renderPanel();
    },
    destroy() {
      detached = true;
      panel.remove();
    },
  };
}
