// Inspection layout only. Column placement does not authorize parallel execution.
const list = value => Array.isArray(value) ? value : [];
const semanticColumns = [
  {id: 'requirements', label: 'Requirements', kinds: ['input', 'project', 'methodology', 'lifecycle', 'templates']},
  {id: 'data', label: 'Data', kinds: ['data', 'platform']},
  {id: 'implementation', label: 'Implementation', kinds: ['action', 'query']},
  {id: 'assembly', label: 'Assembly', kinds: ['assembly', 'integration', 'application-assembly']},
  {id: 'verification', label: 'Verification', kinds: ['binding-check', 'scenario', 'checks', 'application-check', 'application-certificate']},
  {id: 'delivery', label: 'Delivery', kinds: ['publication', 'runtime']},
];

export function developmentTaskStage(kind) {
  return semanticColumns.find(column => column.kinds.includes(kind))?.id || 'other';
}

export function developmentTaskGroups(graph) {
  const nodes = list(graph?.nodes);
  const groups = semanticColumns.map(column => ({...column, nodes: nodes.filter(node => column.kinds.includes(node.kind))})).filter(column => column.nodes.length);
  const unmatched = nodes.filter(node => developmentTaskStage(node.kind) === 'other');
  if (unmatched.length) groups.push({id: 'other', label: 'Other tasks', nodes: unmatched});
  return groups;
}

// Aggregate state is a summary of observed task states, never execution evidence.
export function summarizeDevelopmentTaskStates(nodes) {
  const counts = {};
  for (const node of list(nodes)) { const status = node.status || 'pending'; counts[status] = (counts[status] || 0) + 1; }
  const priority = ['failed', 'error', 'fail', 'running', 'waiting_user', 'awaiting_user', 'blocked', 'stale', 'pending', 'pending_implementation', 'ready'];
  const status = priority.find(key => counts[key]) || Object.keys(counts).find(key => !['completed', 'passed', 'pass', 'ok', 'verified'].includes(key)) || 'completed';
  return {status, counts};
}

export function developmentTaskNeighborhood(graph, selectedId) {
  const predecessors = [...new Set(list(graph?.edges).filter(edge => edge.target === selectedId).map(edge => edge.source))];
  const successors = [...new Set(list(graph?.edges).filter(edge => edge.source === selectedId).map(edge => edge.target))];
  return {predecessors, successors, related: [...new Set([selectedId, ...predecessors, ...successors])].filter(Boolean)};
}

export function layoutDevelopmentTaskGraph(graph, {expandedStages = null} = {}) {
  const nodes = list(graph?.nodes), semantic = graph?.schema === 'aisep-development-task-graph/2';
  const padding = 24, width = semantic ? 208 : 176, gap = 48, nodeHeight = semantic ? 96 : 84;
  if (!semantic) return {semantic, width: Math.max(480, padding * 2 + nodes.length * width + Math.max(0, nodes.length - 1) * gap),
    height: 224, columns: [], positions: nodes.map((node, index) => ({id: node.id, x: padding + index * (width + gap),
      y: 108, width, height: nodeHeight, column: index, row: 0}))};
  const groups = developmentTaskGroups(graph);
  const compact = expandedStages !== null;
  const cardWidth = compact ? 176 : width, columnGap = compact ? 36 : gap;
  const visible = groups.map(group => ({...group, collapsed: compact && group.nodes.length > 1 && !expandedStages.has(group.id)}));
  const maximumRows = Math.max(1, ...visible.map(group => group.collapsed ? 1 : group.nodes.length));
  const height = Math.max(300, 104 + maximumRows * (nodeHeight + 20));
  const visibleNodes = visible.flatMap(group => group.collapsed ? [{id: 'phase.' + group.id, kind: 'phase-group', title: group.label,
    stageId: group.id, memberIds: group.nodes.map(node => node.id), ...summarizeDevelopmentTaskStates(group.nodes)}] : group.nodes);
  const positions = visible.flatMap((group, column) => {
    const entries = group.collapsed ? visibleNodes.filter(node => node.id === 'phase.' + group.id) : group.nodes;
    const contentHeight = group.collapsed ? 136 : entries.length * (nodeHeight + 20) - 20;
    const start = compact ? 64 + (height - 80 - contentHeight) / 2 : 56;
    return entries.map((node, row) => ({id: node.id, stageId: group.id, memberIds: node.memberIds || [node.id],
      x: padding + column * (cardWidth + columnGap), y: start + row * (nodeHeight + 20), width: cardWidth,
      height: group.collapsed ? 136 : nodeHeight, column, row}));
  });
  return {semantic, width: Math.max(480, padding * 2 + groups.length * cardWidth + Math.max(0, groups.length - 1) * columnGap),
    height, visibleNodes, columns: visible.map((group, column) => ({id: group.id, label: group.label,
      collapsed: group.collapsed, count: group.nodes.length, x: padding + column * (cardWidth + columnGap), width: cardWidth})), positions};
}

export function projectDevelopmentTaskConnections(graph, layout) {
  const visible = new Map();
  for (const position of list(layout?.positions)) for (const id of position.memberIds || [position.id]) visible.set(id, position.id);
  const connections = new Map();
  let internalEdges = 0, unresolvedEdges = 0;
  for (const edge of list(graph?.edges)) {
    const source = visible.get(edge.source), target = visible.get(edge.target);
    if (!source || !target) { unresolvedEdges += 1; continue; }
    if (source === target) { internalEdges += 1; continue; }
    const key = JSON.stringify([source, target]);
    if (!connections.has(key)) connections.set(key, {source, target, edges: []});
    connections.get(key).edges.push(edge);
  }
  return {connections: [...connections.values()], internalEdges, unresolvedEdges};
}

// A visual main flow only: omitted routes remain in the exact projection, inspector
// and all-dependencies view. Reduction never changes task definitions or scheduling.
export function selectDevelopmentTaskConnections(projected, {selectedNodeId = '', all = false} = {}) {
  const connections = list(projected?.connections);
  const complete = () => ({...projected, connections: [...connections], omittedConnections: 0, omittedArtifactEdges: 0, reduced: false});
  if (all || connections.length < 2) return complete();
  const adjacency = new Map(), incoming = new Map();
  for (const connection of connections) {
    for (const id of [connection.source, connection.target]) {
      if (!adjacency.has(id)) adjacency.set(id, new Set());
      if (!incoming.has(id)) incoming.set(id, 0);
    }
    if (!adjacency.get(connection.source).has(connection.target)) {
      adjacency.get(connection.source).add(connection.target);
      incoming.set(connection.target, incoming.get(connection.target) + 1);
    }
  }
  const ready = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  let visited = 0;
  for (let index = 0; index < ready.length; index++) {
    const source = ready[index]; visited++;
    for (const target of adjacency.get(source)) {
      incoming.set(target, incoming.get(target) - 1);
      if (incoming.get(target) === 0) ready.push(target);
    }
  }
  // A folded phase can introduce a cycle even when actual task dependencies form
  // a DAG. Keep all routes in that case rather than infer a misleading reduction.
  if (visited !== adjacency.size) return complete();
  const alternativesReach = (source, target) => {
    const seen = new Set([source]), queue = [source];
    for (let index = 0; index < queue.length; index++) {
      for (const next of adjacency.get(queue[index]) || []) {
        if (next === target) return true;
        if (!seen.has(next)) { seen.add(next); queue.push(next); }
      }
    }
    return false;
  };
  const omitted = new Set();
  const ordered = [...connections].sort((left, right) => {
    const leftKey = JSON.stringify([left.source, left.target]), rightKey = JSON.stringify([right.source, right.target]);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  for (const connection of ordered) {
    // Selecting a real task must reveal every direct canonical predecessor and
    // successor, including redundant routes through an aggregate phase.
    if (selectedNodeId && list(connection.edges).some(edge => edge.source === selectedNodeId || edge.target === selectedNodeId)) continue;
    const targets = adjacency.get(connection.source);
    targets.delete(connection.target);
    if (alternativesReach(connection.source, connection.target)) omitted.add(connection);
    else targets.add(connection.target);
  }
  return {...projected, connections: connections.filter(connection => !omitted.has(connection)),
    omittedConnections: omitted.size,
    omittedArtifactEdges: [...omitted].reduce((sum, connection) => sum + list(connection.edges).length, 0),
    reduced: omitted.size > 0};
}

// Match the DSL graph's direct cubic connections. Other task cards do not add
// staircase detours; same-column connections retain their local side gutter.
export function developmentTaskConnectionPath(source, target) {
  const sourceY = source.y + source.height / 2, targetY = target.y + target.height / 2;
  if (source.column === target.column) {
    if (target.row === source.row + 1 && target.y >= source.y + source.height) {
      return `M ${source.x + source.width / 2} ${source.y + source.height} L ${target.x + target.width / 2} ${target.y - 6}`;
    }
    const startX = source.x + source.width, endX = target.x + target.width + 6;
    const gutter = Math.max(startX, endX) + 24;
    return `M ${startX} ${sourceY} C ${gutter} ${sourceY} ${gutter} ${targetY} ${endX} ${targetY}`;
  }
  const forward = target.column > source.column;
  const startX = source.x + (forward ? source.width : 0), targetX = target.x + (forward ? 0 : target.width);
  const endX = targetX + (forward ? -6 : 6), bend = (startX + targetX) / 2;
  return `M ${startX} ${sourceY} C ${bend} ${sourceY} ${bend} ${targetY} ${endX} ${targetY}`;
}

export function navigateDevelopmentTaskGraph(layout, currentId, key) {
  const positions = list(layout?.positions), current = positions.find(position => position.id === currentId);
  if (!current || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return null;
  if (key === 'Home') return positions[0]?.id ?? currentId;
  if (key === 'End') return positions.at(-1)?.id ?? currentId;
  const column = current.column + (key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0);
  const row = current.row + (key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0);
  return positions.filter(position => position.column === column).sort((left, right) =>
    Math.abs(left.row - row) - Math.abs(right.row - row) || left.row - right.row)[0]?.id ?? currentId;
}
