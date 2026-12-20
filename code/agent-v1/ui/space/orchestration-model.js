const VALIDATION_TOOLS = new Set(['run_formal_verifier', 'audit_semantic_grounding', 'submit_verified_candidate']);

export const stringIds = value => Array.isArray(value) ? value.filter(id => typeof id === 'string' && id.length) : [];
export const eventTime = event => {
  const milliseconds = typeof event?.time === 'string' ? Date.parse(event.time) : NaN;
  return Number.isFinite(milliseconds) ? milliseconds : null;
};

export function orderEvents(events) {
  return events.map((event, index) => ({event, seq: Number.isSafeInteger(event?.seq) ? event.seq : index + 1}))
    .filter(item => item.event && typeof item.event.type === 'string')
    .sort((left, right) => left.seq - right.seq)
    .map(item => item.event);
}

export function semanticLabel(label, role) {
  if (typeof label !== 'string' || !label.trim() || label.trim() === role) return null;
  return label;
}

export function buildAgentTree(events) {
  const agents = new Map();
  function readAgent(id, {parentId, role, label, depth, kind}) {
    if (!agents.has(id)) agents.set(id, {id, parentId: null, children: []});
    const agent = agents.get(id);
    if (typeof parentId === 'string') agent.parentId = parentId;
    if (typeof role === 'string') {
      agent.role = role;
      if (agent.label?.trim() === role) delete agent.label;
    }
    const override = semanticLabel(label, agent.role);
    if (override) agent.label = override;
    if (Number.isSafeInteger(depth) && depth >= 0) agent.depth = depth;
    if (typeof kind === 'string') agent.kind = kind;
    return agent;
  }
  for (const event of events) {
    if (typeof event.agentId !== 'string' || !event.agentId) continue;
    const agent = readAgent(event.agentId, event);
    if (event.type === 'agent.started') {
      agent.started = event;
      if (typeof event.goal === 'string') agent.goal = event.goal;
    }
    if (event.type === 'agent.finished') agent.finished = event;
    if (event.type === 'agent.delegated' && typeof event.childId === 'string' && event.childId) {
      const child = readAgent(event.childId, {parentId: agent.id, role: event.childRole, label: event.childLabel});
      if (typeof event.goal === 'string') child.goal = event.goal;
      child.delegation = event;
    }
  }
  const roots = [];
  for (const agent of agents.values()) {
    const parent = agents.get(agent.parentId);
    const visited = new Set([agent]);
    let ancestor = parent;
    while (ancestor && !visited.has(ancestor)) {
      visited.add(ancestor);
      ancestor = agents.get(ancestor.parentId);
    }
    if (parent && !ancestor) parent.children.push(agent);
    else roots.push(agent);
  }
  const ordered = [];
  function traverse(agent, level) {
    agent.level = level;
    agent.depth ??= level;
    ordered.push(agent);
    for (const child of agent.children) traverse(child, level + 1);
  }
  for (const root of roots) traverse(root, 0);
  return {agents, roots, ordered};
}

export function projectTopology(tree, {mode = 'grouped', collapsed = new Set()} = {}) {
  const visibleByAgent = new Map();
  const ordered = [];

  function hide(agents, owner) {
    let count = 0;
    for (const agent of agents) {
      visibleByAgent.set(agent.id, owner);
      count += 1 + hide(agent.children, owner);
    }
    return count;
  }

  function project(agents) {
    const nodes = [];
    for (const agent of agents) {
      const previousNode = nodes.at(-1);
      const previous = previousNode?.attempts.at(-1);
      const ended = eventTime(previous?.finished);
      const started = eventTime(agent.started);
      // Legacy role names do not identify a business unit. Concurrent work has separate attempts.
      const isRetry = mode === 'grouped' && agent.kind === 'specialist' && previous?.kind === 'specialist'
        && agent.label && agent.role === previous.role && agent.label === previous.label
        && ['failed', 'timed_out', 'interrupted', 'blocked'].includes(previous.finished?.status)
        && ended !== null && started !== null && ended <= started
        && !previous.children.length && !agent.children.length;
      if (isRetry) {
        previousNode.attempts.push(agent);
        previousNode.finished = agent.finished;
        visibleByAgent.set(agent.id, previousNode.id);
        continue;
      }
      const node = {...agent, attempts: [agent], children: [], hiddenCount: 0};
      nodes.push(node);
      ordered.push(node);
      visibleByAgent.set(agent.id, agent.id);
      if (collapsed.has(agent.id)) node.hiddenCount = hide(agent.children, agent.id);
      else node.children = project(agent.children);
    }
    return nodes;
  }

  const roots = project(tree.roots);
  return {roots, ordered, visibleByAgent};
}

export function layoutAgentTree({roots}) {
  const positions = new Map();
  let columns = 0;
  let rows = 0;
  function place(agent, row) {
    rows = Math.max(rows, row + 1);
    const first = columns;
    if (agent.children.length) agent.children.forEach(child => place(child, row + 1));
    else columns++;
    positions.set(agent.id, {column: (first + columns - 1) / 2, row});
  }
  roots.forEach(root => place(root, 0));
  return {positions, columns, rows};
}

export function normalizeTimeline(events, visibleEvents = events) {
  let start = null;
  let end = null;
  let cursor = null;
  for (const event of events) {
    const time = eventTime(event);
    if (time === null) continue;
    start = start === null ? time : Math.min(start, time);
    end = end === null ? time : Math.max(end, time);
  }
  for (const event of visibleEvents) {
    const time = eventTime(event);
    if (time !== null) cursor = cursor === null ? time : Math.max(cursor, time);
  }
  const duration = start === null ? null : end - start;
  return {start, end, duration, cursor, position(time) {
    if (!Number.isFinite(time) || duration === null) return null;
    return duration === 0 ? 0 : Math.min(100, Math.max(0, (time - start) / duration * 100));
  }};
}

function interval(started, finished, cursor) {
  const start = eventTime(started);
  const end = finished ? eventTime(finished) : cursor;
  return start !== null && end !== null && end >= start ? {start, end, open: !finished} : null;
}

export function eventContextSamples(event) {
  const nonnegative = value => Number.isFinite(value) && value >= 0 ? value : null;
  const softLimitChars = Number.isFinite(event.softLimitChars) && event.softLimitChars > 0 ? event.softLimitChars : null;
  const hardLimitChars = Number.isFinite(event.hardLimitChars) && event.hardLimitChars > 0 ? event.hardLimitChars : null;
  const time = eventTime(event);
  const sample = (chars, fallback = null) => {
    const contextChars = nonnegative(chars);
    const ratio = contextChars !== null && softLimitChars !== null ? contextChars / softLimitChars * 100 : NaN;
    const utilizationPct = Number.isFinite(ratio) ? ratio : nonnegative(fallback);
    return utilizationPct === null ? null : {event, time, contextChars, softLimitChars, hardLimitChars, utilizationPct};
  };
  const after = sample(event.contextChars, event.utilizationPct);
  const before = event.type === 'context.compacted' && after && sample(event.beforeContextChars);
  if (before) return [{...before, phase: 'before'}, {...after, phase: 'after'}];
  return after ? [after] : [];
}

export function extractContextSeries(events, agentId) {
  const samples = [];
  for (const [index, event] of events.entries()) {
    if (event.agentId !== agentId) continue;
    const next = events[index + 1];
    // A persisted summary is emitted with the post-compaction value just before the compression record.
    const duplicate = event.type === 'context.note_added' && typeof event.noteId === 'string'
      && next?.agentId === agentId && next.type === 'context.compacted' && event.noteId === next.summaryId
      && eventContextSamples(next).at(-1)?.time != null;
    if (!duplicate) samples.push(...eventContextSamples(event));
  }
  return samples;
}

export function contextPressureAxis(samples) {
  const references = [{kind: 'elevated', percent: 65}, {kind: 'soft', percent: 100}];
  const limits = samples.findLast(sample => sample.softLimitChars > 0 && sample.hardLimitChars >= sample.softLimitChars);
  if (limits) references.push({kind: 'hard', percent: limits.hardLimitChars / limits.softLimitChars * 100});
  const ceiling = Math.max(...references.map(ref => ref.percent), ...samples.map(sample => sample.utilizationPct));
  return {references, ceiling, position: percent => percent / ceiling};
}

export function measureParallelPeak({ordered}) {
  const changes = new Map();
  function register(time, direction, work) {
    if (!changes.has(time)) changes.set(time, {started: [], ended: []});
    changes.get(time)[direction].push(work);
  }
  for (const agent of ordered) {
    for (const call of agent.calls) {
      const timed = Number.isFinite(call.start) && Number.isFinite(call.end) && call.end > call.start;
      if (!timed || (call.kind === 'tool' && call.tool === 'delegate')) continue;
      const work = {agent, call};
      register(call.start, 'started', work);
      register(call.end, 'ended', work);
    }
  }
  const active = new Set();
  let peak = null;
  for (const time of [...changes.keys()].sort((left, right) => left - right)) {
    const {started, ended} = changes.get(time);
    for (const work of ended) active.delete(work);
    for (const work of started) active.add(work);
    const specialists = [...active].filter(({agent, call}) =>
      agent.parentId && call.kind === 'model' && call.begin.toolCallId != null);
    const agents = new Set();
    for (const {agent, call} of active) {
      // The parent's tool interval contains this child model execution.
      const nested = call.kind === 'tool' && specialists.some(work => work.agent.parentId === agent.id
        && work.call.begin.toolCallId === call.id && (!work.call.tool || work.call.tool === call.tool));
      if (!nested) agents.add(agent.id);
    }
    if (agents.size) peak = Math.max(peak ?? 0, agents.size);
  }
  return peak;
}

function hydrateNote(noteContents, hash) {
  const record = hash && noteContents && typeof noteContents === 'object' ? noteContents[hash] : null;
  if (!record || typeof record.text !== 'string') return {};
  return {
    text: record.text,
    ...(typeof record.role === 'string' ? {noteRole: record.role} : {}),
    ...(record.anchors ? {anchors: record.anchors} : {}),
  };
}

function updateNotes(agent, event, agents, noteContents, stepIndex) {
  function store(id, data) {
    agent.notes.set(id, {...agent.notes.get(id), id, ...data});
  }
  switch (event.type) {
    case 'context.note_added':
      if (typeof event.noteId === 'string') {
        store(event.noteId, {
          archived: false,
          chars: event.chars,
          hash: event.noteHash,
          ...hydrateNote(noteContents, event.noteHash),
        });
      }
      break;
    case 'context.compacted': {
      const ids = stringIds(event.ids);
      const beforeNotes = ids.map(id => {
        const existing = agent.notes.get(id);
        return existing ? {...existing, id} : {id};
      });
      for (const id of ids) store(id, {archived: true});
      if (typeof event.summaryId === 'string') store(event.summaryId, {archived: false, text: event.summary, anchors: event.anchors});
      else if (event.summaryRetained === true && typeof event.summary === 'string') {
        agent.budgetSummary = {text: event.summary, anchors: event.anchors};
      }
      agent.compactions.push({
        stepIndex,
        seq: event.seq ?? stepIndex,
        agentId: agent.id,
        trigger: event.trigger ?? null,
        ids,
        beforeNotes,
        summaryId: typeof event.summaryId === 'string' ? event.summaryId : null,
        summary: typeof event.summary === 'string' ? event.summary : '',
        anchors: event.anchors ?? null,
        beforeChars: event.beforeChars,
        afterChars: event.afterChars,
        beforeContextChars: event.beforeContextChars,
        contextChars: event.contextChars,
      });
      break;
    }
    case 'context.restored': {
      const ids = stringIds(event.ids);
      for (const id of ids) store(id, {archived: false});
      agent.restorations.push({
        stepIndex,
        seq: event.seq ?? stepIndex,
        agentId: agent.id,
        ids,
        restoredNotes: ids.map(id => {
          const existing = agent.notes.get(id);
          return existing ? {...existing, id} : {id};
        }),
        beforeChars: event.beforeChars,
        afterChars: event.afterChars,
      });
      break;
    }
    case 'agent.delegated': {
      const child = agents.get(event.childId);
      const noteIds = stringIds(event.noteIds);
      const hashes = Array.isArray(event.noteHashes) ? event.noteHashes : [];
      noteIds.forEach((id, index) => {
        const inherited = agent.notes.get(id);
        const hash = inherited?.hash ?? (typeof hashes[index] === 'string' ? hashes[index] : undefined);
        child?.notes.set(id, {...inherited, id, ...(hash ? {hash, ...hydrateNote(noteContents, hash)} : {}), archived: false});
      });
      break;
    }
  }
}

export function findContextEventSteps(events) {
  const compactions = [];
  const restorations = [];
  for (const [index, event] of events.entries()) {
    const stepIndex = index + 1;
    if (event.type === 'context.compacted') compactions.push({stepIndex, seq: event.seq ?? stepIndex, agentId: event.agentId, trigger: event.trigger ?? null});
    if (event.type === 'context.restored') restorations.push({stepIndex, seq: event.seq ?? stepIndex, agentId: event.agentId});
  }
  return {compactions, restorations};
}

function updateCalls(calls, event) {
  const [kind, phase] = event.type.split('.');
  if (kind !== 'model' && kind !== 'tool') return;
  const id = kind === 'model' ? event.call : event.toolCallId;
  if (phase === 'started') calls.push({kind, id, tool: event.tool, begin: event});
  if (phase === 'finished') {
    const matching = calls.find(call => call.kind === kind && call.id === id && !call.finish && (id != null || call.tool === event.tool));
    if (matching) matching.finish = event;
    else calls.push({kind, id, tool: event.tool, finish: event});
  }
}

export function buildReplayState(events, step = events.length, {noteContents = null} = {}) {
  const visible = events.slice(0, step);
  const currentEvent = visible.at(-1) ?? null;
  const tree = buildAgentTree(visible);
  const timeline = normalizeTimeline(events, visible);
  const root = tree.roots.find(agent => agent.role === 'aisep.coordinator')
    ?? tree.roots.find(agent => agent.role === 'coordinator') ?? tree.roots[0];
  const coordinator = root?.role === 'aisep.coordinator'
    ? root.children.find(agent => agent.delegation?.dispatch === 'stage') : root;
  let levels = 0;
  for (const agent of tree.ordered) {
    agent.interval = interval(agent.started, agent.finished, timeline.cursor);
    agent.calls = [];
    agent.markers = [];
    agent.notes = new Map();
    agent.compactions = [];
    agent.restorations = [];
    levels = Math.max(levels, agent.depth + 1);
  }
  for (const [index, event] of visible.entries()) {
    const agent = tree.agents.get(event.agentId);
    if (!agent) continue;
    updateNotes(agent, event, tree.agents, noteContents, index + 1);
    updateCalls(agent.calls, event);
    if (event.type === 'context.compacted') agent.markers.push({code: 'C', event});
    if (event.type === 'context.restored') agent.markers.push({code: 'R', event});
    if (event.type === 'candidate.validated' || (event.type === 'tool.finished' && VALIDATION_TOOLS.has(event.tool))) {
      agent.markers.push({code: 'V', event});
    }
  }
  let modelCalls = 0;
  let modelDuration = null;
  for (const agent of tree.ordered) {
    for (const call of agent.calls) {
      Object.assign(call, interval(call.begin, call.finish, timeline.cursor));
      if (call.kind !== 'model') continue;
      if (call.begin) modelCalls++;
      if (call.finish && Number.isFinite(call.end)) modelDuration = (modelDuration ?? 0) + call.end - call.start;
    }
  }
  const dispatchTier = coordinator ? visible.findLast(event => event.agentId === coordinator.id
    && typeof event.dispatchTier === 'string' && event.dispatchTier)?.dispatchTier ?? null : null;
  return {currentEvent, tree, root, timeline, levels, modelCalls, modelDuration, dispatchTier,
    parallelPeak: measureParallelPeak(tree), context: coordinator ? extractContextSeries(visible, coordinator.id) : []};
}

export function orchestrationStageStats(events) {
  return {
    agents: new Set(events.filter(event => event.type === 'agent.started').map(event => event.agentId)).size,
    compactions: events.filter(event => event.type === 'context.compacted').length,
  };
}

export function defaultOrchestrationStage(stages) {
  const draft = stages.findLastIndex(run => run.stage === 'draft');
  if (draft >= 0) return draft;
  return stages.reduce((best, run, index) => run.events.length > stages[best].events.length ? index : best, 0);
}
