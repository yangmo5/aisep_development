import { workStageName } from './kernel-inspector.mjs'

const stageNames = {
  coordinate: ['安排本轮任务', 'Coordinate tasks'],
  contract: ['整理业务契约', 'Prepare contract'],
  expectation: ['起草验收预期', 'Draft acceptance expectations'],
  ui: ['设计界面', 'Design interface'],
  verify: ['核验业务结果', 'Verify behavior'],
  render: ['生成试用页面', 'Render prototype'],
  semanticMap: ['关联规则与来源', 'Link rules to sources'],
  question: ['准备澄清问题', 'Prepare clarification'],
  preserve: ['核对已有行为', 'Check existing behavior'],
  assemble: ['组装应用', 'Assemble app'],
  package: ['打包应用', 'Package app'],
  checkPackage: ['检查交付包', 'Check package'],
  deliver: ['准备交付', 'Prepare delivery'],
  'module-b-plan': ['Module B/C 工作流编译', 'Module B/C Workflow Compile'],
  'module-c-task': ['Module C 契约任务', 'Module C Contract Task'],
  'acceptance-gate': ['黑盒与质量契约验收', 'Acceptance & Quality Gate'],
}

export function collaborationStage(stage, t) {
  return Object.hasOwn(stageNames, stage) ? t(...stageNames[stage]) : workStageName(stage, t)
}

const list = (value) => Array.isArray(value) ? value : []
export const timeOf = (value) => typeof value === 'string' ? Date.parse(value) : NaN
export const activeRun = (run) => !run.finishedAt && ['pending', 'running'].includes(run.status)

// Only the new response owns dependencies and execution status. An earlier
// server returns its regular conversation journal for this query parameter.
export function collaborationResponse(payload) {
  if (!Array.isArray(payload?.runs)) {
    if (Array.isArray(payload?.turns)) return null
    throw new Error('INVALID_COLLABORATION_RESPONSE')
  }
  return payload.runs.filter((run) => typeof run?.id === 'string' && ['turn', 'delivery'].includes(run.kind))
    .map((run) => ({
      ...run,
      nodes: list(run.nodes).filter((node) => typeof node?.id === 'string' && typeof node.stage === 'string'),
      events: list(run.events).filter((event) => typeof event?.type === 'string'),
    }))
}

export function collaborationHistory(runs, turns) {
  const tracked = new Set(runs.filter((run) => run.kind === 'turn').map((run) => run.requestId))
  const recorded = runs.map((run) => ({ key: `run:${run.id}`, at: run.startedAt, run }))
  const archive = turns.filter((turn) => !tracked.has(turn.requestId) && turn.workSteps?.some((step) => step.key))
    .map((turn) => ({
      key: `archive:${turn.requestId}`,
      at: turn.startedAt ?? turn.createdAt ?? turn.workSteps[0]?.at,
      turn,
    }))
  return [...recorded, ...archive].sort((a, b) => (timeOf(b.at) || 0) - (timeOf(a.at) || 0))
}

export function collaborationRequestId(entry) {
  return entry?.run?.kind === 'turn' ? entry.run.requestId : entry?.turn?.requestId
}

export function resolveCollaborationRequestIds(requested, kernel, turns = []) {
  if (!requested) return []
  const ids = new Set([requested])
  const versionMatch = /^version-(\d+)$/u.exec(requested)
  if (versionMatch) {
    const number = Number(versionMatch[1])
    const spec = [...list(kernel?.history), kernel?.current].find((item) => item?.number === number)
    const request = spec?.request ?? (number === 1 ? list(turns).find((turn) => turn?.initial)?.requestId : undefined)
    if (request) ids.add(request)
  }
  const linkedTurn = list(turns).find((turn) => ids.has(turn?.requestId))
  const cardId = linkedTurn?.intakeRequestId ?? linkedTurn?.feedbackRequestId
  if (cardId) ids.add(cardId)
  return [...ids]
}

export function findCollaborationEntry(history, requested, kernel, turns = []) {
  const ids = resolveCollaborationRequestIds(requested, kernel, turns)
  for (const id of ids) {
    const match = history.find((item) => collaborationRequestId(item) === id)
    if (match) return match
  }
  return undefined
}

export function eventKind(type) {
  return ({
    'node-start': 'start', 'node-end': 'end', 'node-pending': 'pending',
    'node-superseded': 'superseded',
  })[type] ?? type
}

export function replayTimes(events) {
  return [...new Set(events.map((event) => timeOf(event.at)).filter(Number.isFinite))].sort((a, b) => a - b)
}

export function recordedDecision(run, time) {
  return time === null ? run : run.events.findLast((event) =>
    event.type === 'decision' && timeOf(event.at) <= time,
  )
}

export function recordedNodes(run, time) {
  if (time === null) return run.nodes
  const observed = new Map()
  for (const event of run.events) {
    if (!event.nodeId) continue
    const at = timeOf(event.at)
    const kind = eventKind(event.type)
    if (!(at <= time)) continue
    const evidence = observed.get(event.nodeId) ?? {}
    if (kind === 'start' && !evidence.start) evidence.start = event
    if (kind === 'pending') evidence.pending = event
    if (kind === 'superseded' || event.status === 'superseded') evidence.superseded = event
    else if (kind === 'end') evidence.end = event
    observed.set(event.nodeId, evidence)
  }
  const visible = run.nodes.flatMap((node) => {
    const event = observed.get(node.id)
    const started = timeOf(node.startedAt) <= time || event?.start
    const finished = timeOf(node.finishedAt) <= time || event?.end
    if (event?.superseded || timeOf(node.supersededAt) <= time ||
        (finished && node.status !== 'superseded')) return [node]
    if (event?.end) {
      const { supersededAt, ...prior } = node
      return [{
        ...prior,
        status: event.end.status ?? event.end.message,
        code: event.end.code,
        finishedAt: event.end.at,
      }]
    }
    if (!started && !event?.pending) return []
    // A later result, token count or diagnostic does not belong to this frame.
    return [{
      id: node.id, stage: node.stage, executor: node.executor, dependsOn: node.dependsOn,
      parentId: node.parentId, startedAt: started ? node.startedAt ?? event.start?.at : undefined,
      model: started ? node.model : undefined,
      effort: started ? node.effort : undefined,
      retry: started ? node.retry : undefined,
      status: started ? 'running' : 'pending',
    }]
  })
  const ids = new Set(visible.map((node) => node.id))
  return visible.map((node) => ({
    ...node,
    dependsOn: list(node.dependsOn).filter((id) => ids.has(id)),
    parentId: ids.has(node.parentId) ? node.parentId : undefined,
  }))
}

// A chronological call number only disambiguates recorded calls with the same
// stage and parent. It never asserts that one call retried another.
export function recordedCallAttempts(nodes) {
  const groups = new Map(), result = new Map()
  for (const node of nodes) {
    if (node.executor !== 'model') continue
    const key = JSON.stringify([node.stage, node.label ?? '', node.parentId ?? null])
    groups.set(key, [...(groups.get(key) ?? []), node])
  }
  for (const group of groups.values()) {
    const ordered = [...group].sort((a, b) => timeOf(a.startedAt) - timeOf(b.startedAt))
    const sequential = ordered.length > 1 && ordered.every((node, index) =>
      Number.isFinite(timeOf(node.startedAt)) && (index === 0 ||
        Number.isFinite(timeOf(ordered[index - 1].finishedAt)) &&
        timeOf(ordered[index - 1].finishedAt) <= timeOf(node.startedAt)))
    ordered.forEach((node, index) => result.set(node.id, {
      ordinal: sequential ? index + 1 : null,
      retry: Number.isSafeInteger(node.retry) && node.retry >= 0 ? node.retry : null,
      repeated: group.length > 1,
    }))
  }
  return result
}

export function recordedRetryCount(nodes, turnWork) {
  if (Number.isSafeInteger(turnWork?.calls) && turnWork.calls >= 0 &&
      Number.isSafeInteger(turnWork?.retries) && turnWork.retries >= 0 && turnWork.retries <= turnWork.calls) return turnWork.retries
  const calls = nodes.filter((node) => node.executor === 'model' && node.startedAt)
  if (!calls.length || calls.some((node) => !Number.isSafeInteger(node.retry) || node.retry < 0)) return null
  return calls.filter((node) => node.retry > 0).length
}

export function overlappingTasks(nodes, observedAt) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const running = nodes.filter((node) => Number.isFinite(timeOf(node.startedAt)))
  function includesCall(parent, child) {
    const visited = new Set()
    let id = child.parentId
    while (id && !visited.has(id)) {
      if (id === parent.id) return true
      visited.add(id)
      id = byId.get(id)?.parentId
    }
    return false
  }
  function end(node) {
    return node.status === 'running' ? observedAt : timeOf(node.finishedAt)
  }
  const pairs = new Map()
  for (const [index, a] of running.entries()) {
    for (const b of running.slice(index + 1)) {
      if (includesCall(a, b) || includesCall(b, a)) continue
      const bothRunning = a.status === 'running' && b.status === 'running'
      const haveOverlap = Math.max(timeOf(a.startedAt), timeOf(b.startedAt)) < Math.min(end(a), end(b))
      if (bothRunning || haveOverlap) {
        pairs.set(a.id, [...(pairs.get(a.id) ?? []), b.id])
        pairs.set(b.id, [...(pairs.get(b.id) ?? []), a.id])
      }
    }
  }
  return pairs
}

export function collaborationEdges(nodes) {
  const ids = new Set(nodes.map((node) => node.id))
  const edges = []
  for (const node of nodes) {
    const dependencies = new Set(list(node.dependsOn).filter((id) => id !== node.id && ids.has(id)))
    for (const from of dependencies) edges.push({ from, to: node.id, kind: 'dependency' })
    if (node.parentId !== node.id && ids.has(node.parentId) && !dependencies.has(node.parentId))
      edges.push({ from: node.parentId, to: node.id, kind: 'call' })
  }
  return edges
}

function graphPaths(edges, positions, width, padding, rowGap, columnGap) {
  const center = (id) => positions.get(id).x + positions.get(id).width / 2
  const tracks = [[], []]
  const innerTracks = [[], []]
  const boxes = [...positions.values()]
  const freeTrack = (ends, first) => {
    const free = ends.findIndex((row) => row <= first)
    return free === -1 ? ends.length : free
  }
  const clear = (x, first, last) => !boxes.some((box) => box.row > first && box.row < last &&
    x >= box.x - 2 && x <= box.x + box.width + 2)
  const middle = width / 2
  const rowOf = (id) => positions.get(id).row
  const ordered = [...edges].sort((a, b) => rowOf(a.from) - rowOf(b.from) || rowOf(a.to) - rowOf(b.to))
  const links = ordered.map((edge) => {
    const start = rowOf(edge.from), end = rowOf(edge.to)
    if (end === start + 1) return { ...edge }
    const first = Math.min(start, end), last = Math.max(start, end)
    const sourceX = center(edge.from), targetX = center(edge.to)
    // Use the middle gutter for calls on the same side when clear.
    if (columnGap && edge.kind === 'call' && sourceX === targetX && Math.abs(sourceX - middle) >= 1) {
      const side = Number(sourceX > middle)
      const track = freeTrack(innerTracks[side], first)
      const offset = columnGap / 2 - 3 - track * 3
      const gutter = middle + (side ? offset : -offset)
      if (offset >= 1 && clear(gutter, first, last)) {
        innerTracks[side][track] = last
        return { ...edge, gutter }
      }
    }
    // Outer tracks stay clear of intervening cards.
    const available = tracks.map((ends) => freeTrack(ends, first))
    const midpoint = (sourceX + targetX) / 2
    const side = Number(midpoint > middle + (available[1] - available[0]) * 12)
    const track = available[side]
    tracks[side][track] = last
    const inset = Math.max(5, padding - 6 - track * 5)
    return { ...edge, gutter: side === 0 ? inset : width - inset }
  })
  function ports(at, other) {
    const groups = new Map(), result = new Map()
    for (const link of links) {
      const id = link[at]
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id).push(link)
    }
    for (const [id, group] of groups) {
      group.sort((a, b) => (a.gutter ?? center(a[other])) - (b.gutter ?? center(b[other])))
      const step = Math.min(13, positions.get(id).width / (group.length + 1))
      group.forEach((link, index) => result.set(link, center(id) + (index - (group.length - 1) / 2) * step))
    }
    return result
  }
  const exits = ports('from', 'to'), entries = ports('to', 'from')
  return links.map((link) => {
    const origin = positions.get(link.from), target = positions.get(link.to)
    const x1 = exits.get(link), y1 = origin.y + origin.height
    const x2 = entries.get(link), y2 = target.y - 4
    const mid = (y1 + y2) / 2
    if (link.gutter === undefined) return { ...link, d: `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}` }
    const outer = link.gutter, leave = y1 + rowGap / 2, approach = y2 - rowGap / 2
    return { ...link,
      d: `M ${x1} ${y1} C ${x1} ${leave}, ${outer} ${y1}, ${outer} ${leave} L ${outer} ${approach} C ${outer} ${y2}, ${x2} ${approach}, ${x2} ${y2}`,
    }
  })
}

function reachable(from, successors) {
  const seen = new Set([from])
  for (const id of seen) {
    for (const next of successors.get(id) ?? []) seen.add(next)
  }
  return seen
}

function twoColumnRows(group, positions, callers, middle) {
  const rows = [], free = []
  const nextRow = [0, 0]
  for (const node of group) {
    const parent = positions.get(callers.get(node.id))
    const center = parent && parent.x + parent.width / 2
    if (!parent || Math.abs(center - middle) < 1) {
      free.push(node)
      continue
    }
    const lane = Number(center > middle)
    const index = nextRow[lane]++
    rows[index] ??= [null, null]
    rows[index][lane] = node
  }
  let offset = 0
  for (const row of rows) {
    for (let lane = 0; lane < 2 && offset < free.length; lane++) {
      if (!row[lane]) row[lane] = free[offset++]
    }
  }
  for (; offset < free.length; offset += 2) rows.push(free.slice(offset, offset + 2))
  return rows
}

export function collaborationLayout(nodes, edges, width) {
  const compact = width < 450
  const padding = edges.length ? (compact ? 19 : 24) : 12, gap = compact ? 14 : 20
  const columns = Math.max(1, Math.min(4, Math.floor((width - 2 * padding + gap) / (142 + gap))))
  const cardWidth = Math.min(190, (width - 2 * padding - (columns - 1) * gap) / columns)
  const cardHeight = compact ? 52 : 56
  const rowGap = columns === 2 ? 16 : 24
  const rowHeight = cardHeight + rowGap
  const padY = nodes.length > 1 ? (compact ? 13 : 17) : 14
  const levels = new Map(nodes.map(({ id }) => [id, 0]))
  const unresolved = new Map(nodes.map(({ id }) => [id, 0]))
  const successors = new Map(nodes.map(({ id }) => [id, []]))
  const predecessors = new Map(nodes.map(({ id }) => [id, []]))
  const callChildren = new Map(), callers = new Map()
  function orderAfter(from, to) {
    successors.get(from).push(to)
    unresolved.set(to, unresolved.get(to) + 1)
  }
  for (const { from, to, kind } of edges) {
    orderAfter(from, to)
    predecessors.get(to).push(from)
    if (kind === 'call') {
      if (!callChildren.has(from)) callChildren.set(from, [])
      callChildren.get(from).push(to)
      callers.set(to, from)
    }
  }
  for (const { from, to, kind } of edges) {
    if (kind !== 'dependency' || !callChildren.has(from)) continue
    const branch = reachable(from, callChildren)
    if (branch.has(to)) continue
    const afterTarget = reachable(to, successors)
    for (const child of branch) {
      if (child === from || afterTarget.has(child) || successors.get(child).includes(to)) continue
      // Keep the branch's calls before its downstream task in the drawing.
      // Only the recorded edges below are rendered or presented as evidence.
      orderAfter(child, to)
    }
  }
  const ready = nodes.filter(({ id }) => unresolved.get(id) === 0).map(({ id }) => id)
  for (const from of ready) {
    for (const to of successors.get(from)) {
      levels.set(to, Math.max(levels.get(to), levels.get(from) + 1))
      unresolved.set(to, unresolved.get(to) - 1)
      if (unresolved.get(to) === 0) ready.push(to)
    }
  }
  const byLevel = new Map()
  for (const node of nodes) {
    const level = levels.get(node.id)
    if (!byLevel.has(level)) byLevel.set(level, [])
    byLevel.get(level).push(node)
  }
  const positions = new Map()
  function incomingCenter(id) {
    const known = predecessors.get(id).map((from) => positions.get(from)).filter(Boolean)
    return known.length ? known.reduce((total, box) => total + box.x + box.width / 2, 0) / known.length : width / 2
  }
  let row = 0
  for (const level of [...byLevel.keys()].sort((a, b) => a - b)) {
    const group = byLevel.get(level).sort((a, b) => incomingCenter(a.id) - incomingCenter(b.id))
    const rows = columns === 2 ? twoColumnRows(group, positions, callers, width / 2) :
      Array.from({ length: Math.ceil(group.length / columns) }, (_, index) =>
        group.slice(index * columns, (index + 1) * columns))
    for (const line of rows) {
      const left = (width - line.length * cardWidth - (line.length - 1) * gap) / 2
      for (const [index, node] of line.entries()) {
        if (!node) continue
        positions.set(node.id, {
          x: left + index * (cardWidth + gap),
          y: padY + row * rowHeight,
          width: cardWidth,
          height: cardHeight,
          row,
        })
      }
      row++
    }
  }
  return {
    positions,
    paths: graphPaths(edges, positions, width, padding, rowGap, columns === 2 ? gap : 0),
    height: 2 * padY + Math.max(0, row - 1) * rowHeight + cardHeight,
  }
}
