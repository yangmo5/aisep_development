import { collaborationStage, timeOf } from './kernel-collaboration.mjs'

const list = (v) => (Array.isArray(v) ? v : [])

export const LANE_LABELS = {
  'lane-0-qa': ['Lane 0 · 问答', 'Lane 0 · Q&A'],
  'lane-1-presentation': ['Lane 1 · 界面调整', 'Lane 1 · UI polish'],
  'lane-2-clarify': ['Lane 2 · 澄清', 'Lane 2 · Clarify'],
  'lane-3-local-rule': ['Lane 3 · 局部规则', 'Lane 3 · Local rule'],
  'lane-4-structural': ['Lane 4 · 结构变更', 'Lane 4 · Structural'],
}

export const SHAPE_LABELS = {
  direct: ['直达 · 1 节点', 'Direct · 1 node'],
  'single-hop': ['单跳复用', 'Single-hop reuse'],
  'clarify-gate': ['深度澄清闸门', 'Clarification gate'],
  'plan-gate': ['方案确认闸门', 'Plan approval gate'],
  'dynamic-dag': ['动态并行 DAG', 'Dynamic parallel DAG'],
}

export const STRATEGY_LABELS = {
  'grill-me': ['自动启用 Grill-Me', 'Auto Grill-Me'],
  plan: ['自动启用 Plan', 'Auto Plan'],
  boost: ['自动启用 Boost', 'Auto Boost'],
}

export const EDGE_TYPE_LABELS = {
  artifact: ['产物依赖', 'Artifact'],
  gate: ['确认闸门', 'Gate'],
  ambiguity: ['澄清阻塞', 'Ambiguity'],
  replan: ['中途改图', 'Replan'],
  dependency: ['前置依赖', 'Depends on'],
}

export const STEP_STATUS_LABELS = {
  completed: ['已完成', 'Completed'],
  running: ['执行中', 'Running'],
  waiting: ['等待确认', 'Awaiting approval'],
  clarifying: ['等待澄清', 'Awaiting reply'],
  blocked: ['已拦截', 'Blocked'],
  failed: ['发现反例', 'Counterexample'],
  reused: ['已复用', 'Reused'],
  pending: ['待执行', 'Pending'],
  healed: ['自愈通过', 'Healed'],
}

export const AGENT_LABELS = {
  coordinator: ['总协调者', 'Coordinator'],
  'product-analyst': ['需求分析员', 'Product analyst'],
  'contract-author': ['契约起草员', 'Contract author'],
  'expectation-verifier': ['独立核验员', 'Expectation verifier'],
  'preservation-guard': ['保持守卫', 'Preservation guard'],
  'ui-builder': ['界面构建员', 'UI builder'],
  'visual-critic': ['界面审视', 'Visual critic'],
  'delivery-orchestrator': ['交付编排器 (B/C)', 'Delivery orchestrator'],
  'coding-harness': ['编码代理 (Harness)', 'Coding harness'],
}

export const KIND_LABELS = {
  route: ['路由决策', 'Route'],
  analysis: ['需求分析', 'Analysis'],
  clarify: ['澄清', 'Clarify'],
  'workflow-wave': ['任务契约波次', 'Contract wave'],
  draft: ['规则起草', 'Draft'],
  verify: ['独立核验', 'Verify'],
  counterexample: ['反例分歧', 'Counterexample'],
  'peer-fix': ['定向修复', 'Peer fix'],
  'peer-repair': ['定向修复', 'Peer repair'],
  preserve: ['保持检查', 'Preservation'],
  ui: ['界面生成', 'UI build'],
  escalation: ['自动升级', 'Escalation'],
  answer: ['直接答复', 'Direct answer'],
  plan: ['方案闸门', 'Plan gate'],
}

const VALID_SHAPES = new Set(Object.keys(SHAPE_LABELS))
const VALID_STRATEGIES = new Set(Object.keys(STRATEGY_LABELS))
const VALID_EDGES = new Set(Object.keys(EDGE_TYPE_LABELS))

const STAGE_TO_AGENT = {
  coordinate: 'coordinator',
  intake: 'product-analyst',
  productDraft: 'product-analyst',
  productReview: 'product-analyst',
  feedback: 'product-analyst',
  advice: 'product-analyst',
  question: 'product-analyst',
  clarify: 'product-analyst',
  contract: 'contract-author',
  draft: 'contract-author',
  reviseRules: 'contract-author',
  semanticMap: 'contract-author',
  expectation: 'expectation-verifier',
  independent: 'expectation-verifier',
  verify: 'expectation-verifier',
  reviseChecks: 'expectation-verifier',
  preserve: 'preservation-guard',
  ui: 'ui-builder',
  render: 'ui-builder',
  drawing: 'ui-builder',
  reviseView: 'ui-builder',
  resumeView: 'ui-builder',
  inspectView: 'visual-critic',
  install: 'coordinator',
  preview: 'coordinator',
  assemble: 'coordinator',
  package: 'coordinator',
  checkPackage: 'expectation-verifier',
  deliver: 'coordinator',
}

const STAGE_TO_KIND = {
  coordinate: 'route',
  intake: 'analysis',
  productDraft: 'analysis',
  productReview: 'analysis',
  question: 'clarify',
  clarify: 'clarify',
  contract: 'draft',
  draft: 'draft',
  reviseRules: 'peer-fix',
  expectation: 'verify',
  independent: 'verify',
  verify: 'verify',
  preserve: 'preserve',
  ui: 'ui',
  render: 'ui',
  drawing: 'ui',
  reviseView: 'ui',
  inspectView: 'ui',
}

const tr = (t, zh, en) => (t ? t(zh, en) : zh)

function uniqueStrings(items) {
  const out = []
  const seen = new Set()
  for (const item of list(items)) {
    if (typeof item !== 'string') continue
    const clean = item.trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

export function inferLane(run) {
  if (run?.lane && Object.hasOwn(LANE_LABELS, run.lane)) return run.lane
  const entries = run?.ledger ?? run?.blackboard
  const bbLane = list(entries).findLast((item) => item?.lane && Object.hasOwn(LANE_LABELS, item.lane))?.lane
  if (bbLane) return bbLane
  const route = run?.route
  if (route === 'direct') return 'lane-0-qa'
  if (route === 'clarify') return 'lane-2-clarify'
  if (route === 'delegate') return 'lane-1-presentation'
  if (run?.reason === 'LOCAL_CHANGE') return 'lane-3-local-rule'
  return 'lane-4-structural'
}

export function normalizeBlackboard(run, t) {
  const source = Array.isArray(run?.ledger) && run.ledger.length
    ? run.ledger
    : Array.isArray(run?.blackboard) && run.blackboard.length
      ? run.blackboard
      : null
  if (source) {
    return source.map((item, idx) => ({
      seq: Number.isSafeInteger(item.seq) ? item.seq : idx + 1,
      lane: item.lane ?? inferLane(run),
      agent: item.agent || 'coordinator',
      kind: item.kind || 'route',
      status: item.status || 'completed',
      refs: list(item.refs),
      startedAt: item.startedAt ?? null,
      finishedAt: item.finishedAt ?? null,
      durationMs: Number.isFinite(item.durationMs) ? item.durationMs : null,
      tokens: Number.isFinite(item.tokens) ? item.tokens : null,
      summary: item.summary || '',
      escalatedFrom: item.escalatedFrom ?? null,
      mismatch: item.mismatch ?? null,
      synthesized: item.synthesized === true,
      nodeId: item.nodeId ?? undefined,
      stage: item.stage ?? undefined,
      edgeType: VALID_EDGES.has(item.edgeType) ? item.edgeType : undefined,
      replanInserted: item.replanInserted === true,
      reusedArtifacts: uniqueStrings(item.reusedArtifacts),
      strategyDecision: item.strategyDecision && typeof item.strategyDecision === 'object' ? item.strategyDecision : null,
    }))
  }
  const lane = inferLane(run)
  return list(run?.nodes).map((node, idx) => {
    const start = timeOf(node.startedAt), end = timeOf(node.finishedAt)
    const durationMs = Number.isFinite(node.ms) ? node.ms
      : Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : null
    const agent = STAGE_TO_AGENT[node.stage] ?? 'coordinator'
    const kind = STAGE_TO_KIND[node.stage] ?? 'route'
    return {
      seq: idx + 1,
      lane,
      agent,
      kind,
      status: node.status || 'completed',
      refs: list(node.dependsOn),
      startedAt: node.startedAt ?? null,
      finishedAt: node.finishedAt ?? null,
      durationMs,
      tokens: Number.isFinite(node.tokens) ? node.tokens : null,
      summary: t ? collaborationStage(node.stage, t) : node.stage,
      escalatedFrom: null,
      mismatch: null,
      synthesized: true,
      nodeId: node.id,
      stage: node.stage,
      edgeType: undefined,
      replanInserted: false,
      reusedArtifacts: [],
      strategyDecision: null,
    }
  })
}

function inferEdgeType(entry, idx, prev) {
  if (VALID_EDGES.has(entry.edgeType)) return entry.edgeType
  if (entry.replanInserted || entry.kind === 'peer-fix' || entry.kind === 'peer-repair' || entry.kind === 'escalation') {
    return 'replan'
  }
  if (entry.kind === 'clarify' || prev?.kind === 'clarify') return 'ambiguity'
  if (entry.kind === 'plan' || entry.status === 'waiting') return 'gate'
  if (idx === 0) return 'dependency'
  return 'artifact'
}

function inferShapeFromEntries(run, entries, lane, activeStrategies) {
  const explicit = run?.compiledWorkflow?.shape
    ?? run?.coordinatorSummary?.shape
    ?? entries.findLast((e) => VALID_SHAPES.has(e.strategyDecision?.shape))?.strategyDecision?.shape
  if (VALID_SHAPES.has(explicit)) return explicit
  if (run?.route === 'direct' || lane === 'lane-0-qa') return 'direct'
  if (run?.route === 'clarify' || lane === 'lane-2-clarify') return 'clarify-gate'
  if (run?.route === 'delegate' || lane === 'lane-1-presentation') return 'single-hop'
  if (activeStrategies.includes('plan') && entries.length <= 3) return 'plan-gate'
  if (entries.length <= 1) return 'direct'
  if (entries.length === 2 && !entries.some((e) => e.kind === 'clarify')) return 'single-hop'
  return 'dynamic-dag'
}

function inferReusedArtifacts(run, entries, shape, lane) {
  const collected = [
    ...list(run?.compiledWorkflow?.reusedArtifacts),
    ...list(run?.coordinatorSummary?.reusedArtifacts),
    ...entries.flatMap((e) => list(e.reusedArtifacts)),
  ]
  const unique = uniqueStrings(collected)
  if (unique.length) return unique
  if (shape === 'direct' || lane === 'lane-0-qa') return ['contract.json', 'ui/index.html']
  if (shape === 'single-hop' || lane === 'lane-1-presentation') return ['contract.json', 'tests/expectations.json']
  if (run?.kind === 'delivery') return ['contract.json', 'ui/index.html']
  return []
}

function deriveStepLabel(entry, t) {
  if (typeof entry.label === 'string' && entry.label.trim()) return entry.label.trim()
  if (Object.hasOwn(KIND_LABELS, entry.kind)) return tr(t, ...KIND_LABELS[entry.kind])
  if (entry.stage && t) return collaborationStage(entry.stage, t)
  return entry.kind || tr(t, '步骤', 'Step')
}

export function deriveCompiledWorkflow(run, entries, lane, escalatedFrom, counterexamples, t) {
  const backend = run?.compiledWorkflow && typeof run.compiledWorkflow === 'object' ? run.compiledWorkflow : null
  const ledgerDecision = entries.findLast((e) => e.strategyDecision)?.strategyDecision
  const activeStrategies = uniqueStrings([
    ...list(backend?.activeStrategies),
    ...list(run?.coordinatorSummary?.activeStrategies),
    ...list(ledgerDecision?.activeStrategies),
  ]).filter((id) => VALID_STRATEGIES.has(id))

  if (!activeStrategies.length && !backend) {
    if (lane === 'lane-2-clarify' && entries.some((e) => e.kind === 'clarify')) activeStrategies.push('grill-me')
    if (entries.some((e) => e.kind === 'plan')) activeStrategies.push('plan')
    if (counterexamples.length > 0 || entries.some((e) => e.replanInserted || e.kind === 'peer-fix' || e.kind === 'peer-repair')) {
      activeStrategies.push('boost')
    }
  }

  const shape = inferShapeFromEntries(run, entries, lane, activeStrategies)
  const reusedArtifacts = inferReusedArtifacts(run, entries, shape, lane)

  const strategyReasons = uniqueStrings([
    ...list(backend?.strategyReasons),
    ...list(run?.coordinatorSummary?.strategyReasons),
    ...list(ledgerDecision?.reasons),
  ])

  let fallbackReason = ''
  if (!strategyReasons.length) {
    const laneLabel = Object.hasOwn(LANE_LABELS, lane) ? tr(t, ...LANE_LABELS[lane]) : lane
    if (escalatedFrom) {
      const escLabel = Object.hasOwn(LANE_LABELS, escalatedFrom) ? tr(t, ...LANE_LABELS[escalatedFrom]) : escalatedFrom
      fallbackReason = tr(
        t,
        `协调者检测到改动超出原范围，由 ${escLabel} 自动升级至 ${laneLabel}。`,
        `Coordinator detected scope beyond the initial path and escalated from ${escLabel} to ${laneLabel}.`,
      )
    } else if (shape === 'direct') {
      fallbackReason = tr(
        t,
        '纯只读问答，复用现有契约与页面，单节点直接作答。',
        'Read-only question answered in a single direct node while reusing existing artifacts.',
      )
    } else if (shape === 'single-hop') {
      fallbackReason = tr(
        t,
        '局部界面修订，复用已验证业务契约与预期，单跳更新。',
        'Targeted UI update reusing verified contract and expectations.',
      )
    } else if (shape === 'clarify-gate') {
      fallbackReason = tr(
        t,
        '存在关键未决边界，暂停后续步骤等待用户澄清。',
        'Key boundary decisions remain open; downstream execution paused for clarification.',
      )
    } else if (shape === 'plan-gate') {
      fallbackReason = tr(
        t,
        '改动影响范围较大，先生成执行方案等待确认。',
        'Broad change scope; paused with an execution plan for confirmation.',
      )
    } else {
      fallbackReason = tr(
        t,
        `按 ${laneLabel} 动态编排 ${entries.length} 个真实执行节点。`,
        `Dynamically compiled ${entries.length} real execution ${entries.length === 1 ? 'node' : 'nodes'} for ${laneLabel}.`,
      )
    }
  }

  const rawSteps = Array.isArray(backend?.steps) && backend.steps.length ? backend.steps : null
  const entryBySeq = new Map(entries.map((e) => [e.seq, e]))
  const steps = rawSteps
    ? rawSteps.map((step, idx) => {
        const seq = Number.isSafeInteger(step.seq) ? step.seq : idx + 1
        const ledgerItem = entryBySeq.get(seq)
        const prev = idx > 0 ? rawSteps[idx - 1] : null
        const replanInserted = step.replanInserted === true || ledgerItem?.replanInserted === true
        const edgeType = VALID_EDGES.has(step.edgeType)
          ? step.edgeType
          : inferEdgeType({ ...ledgerItem, ...step, replanInserted }, idx, prev)
        return {
          id: step.id || `step-${seq}`,
          seq,
          stepOrder: Number.isSafeInteger(step.stepOrder) ? step.stepOrder : idx + 1,
          agent: step.agent || ledgerItem?.agent || 'coordinator',
          kind: step.kind || ledgerItem?.kind || 'route',
          status: step.status || ledgerItem?.status || 'completed',
          label: deriveStepLabel({ ...ledgerItem, ...step }, t),
          summary: step.summary || ledgerItem?.summary || '',
          durationMs: Number.isFinite(step.durationMs) ? step.durationMs : (ledgerItem?.durationMs ?? null),
          tokens: Number.isFinite(step.tokens) ? step.tokens : (ledgerItem?.tokens ?? null),
          dependsOn: list(step.dependsOn),
          edgeType,
          replanInserted,
          mismatch: step.mismatch ?? ledgerItem?.mismatch ?? null,
          refs: list(step.refs?.length ? step.refs : ledgerItem?.refs),
          nodeId: step.nodeId ?? ledgerItem?.nodeId ?? undefined,
        }
      })
    : entries.map((entry, idx) => {
        const prev = idx > 0 ? entries[idx - 1] : null
        const replanInserted = entry.replanInserted === true || entry.kind === 'peer-fix' || entry.kind === 'peer-repair' || entry.kind === 'escalation'
        return {
          id: entry.nodeId || `step-${entry.seq}`,
          seq: entry.seq,
          stepOrder: idx + 1,
          agent: entry.agent,
          kind: entry.kind,
          status: entry.status,
          label: deriveStepLabel(entry, t),
          summary: entry.summary,
          durationMs: entry.durationMs,
          tokens: entry.tokens,
          dependsOn: prev ? [`step-${prev.seq}`] : [],
          edgeType: inferEdgeType({ ...entry, replanInserted }, idx, prev),
          replanInserted,
          mismatch: entry.mismatch,
          refs: entry.refs,
          nodeId: entry.nodeId,
        }
      })

  const replans = Array.isArray(backend?.replans) && backend.replans.length
    ? backend.replans
    : steps
        .filter((s) => s.replanInserted)
        .map((s) => ({ seq: s.seq, kind: s.kind, summary: s.summary, insertedNodes: [s.id] }))

  return {
    shape,
    activeStrategies,
    strategyReasons: strategyReasons.length ? strategyReasons : (fallbackReason ? [fallbackReason] : []),
    reusedArtifacts,
    replans,
    steps,
  }
}

export function buildSwimlane(run, time = null, t) {
  const entries = normalizeBlackboard(run, t)
  const visible = time === null
    ? entries
    : entries.filter((item) => {
        const at = timeOf(item.startedAt ?? item.finishedAt)
        return !Number.isFinite(at) || at <= time
      })

  const timestamps = []
  let totalDuration = 0
  let totalTokens = 0
  let hasTokens = false
  for (const item of visible) {
    const s = timeOf(item.startedAt), e = timeOf(item.finishedAt)
    if (Number.isFinite(s)) timestamps.push(s)
    if (Number.isFinite(e)) timestamps.push(e)
    if (Number.isFinite(item.durationMs) && item.durationMs > 0) totalDuration += item.durationMs
    if (Number.isFinite(item.tokens) && item.tokens >= 0) {
      totalTokens += item.tokens
      hasTokens = true
    }
  }
  const runStart = timeOf(run?.startedAt)
  const runEnd = timeOf(run?.finishedAt)
  const minTime = timestamps.length
    ? Math.min(...timestamps, ...(Number.isFinite(runStart) ? [runStart] : []))
    : (Number.isFinite(runStart) ? runStart : 0)
  const rawMax = Math.max(
    ...(timestamps.length ? timestamps : [minTime]),
    ...(Number.isFinite(runEnd) && time === null ? [runEnd] : []),
    ...(time !== null ? [time] : []),
  )
  const useSequentialDurations = totalDuration > 0 && (rawMax - minTime) < totalDuration * 0.25
  const effectiveSpan = useSequentialDurations ? totalDuration : Math.max(1, rawMax - minTime)

  const agentOrder = Object.keys(AGENT_LABELS)
  const rowsMap = new Map()
  let cursor = 0
  for (const item of visible) {
    if (!rowsMap.has(item.agent)) rowsMap.set(item.agent, [])
    let startMs, endMs, leftPct, widthPct
    if (useSequentialDurations) {
      const dur = Number.isFinite(item.durationMs) && item.durationMs > 0 ? item.durationMs : Math.round(totalDuration / Math.max(1, visible.length))
      startMs = minTime + cursor
      endMs = startMs + dur
      leftPct = Math.max(0, Math.min(94, (cursor / effectiveSpan) * 100))
      widthPct = Math.max(6, Math.min(100 - leftPct, (dur / effectiveSpan) * 100))
      cursor += dur
    } else {
      const s = timeOf(item.startedAt)
      const e = item.status === 'running' ? rawMax : timeOf(item.finishedAt)
      startMs = Number.isFinite(s) ? s : minTime
      endMs = Number.isFinite(e) && e >= startMs ? e
        : Number.isFinite(item.durationMs) ? startMs + item.durationMs : startMs
      leftPct = Math.max(0, Math.min(94, ((startMs - minTime) / effectiveSpan) * 100))
      const rawWidthPct = ((Math.max(0, endMs - startMs)) / effectiveSpan) * 100
      widthPct = Math.max(6, Math.min(100 - leftPct, rawWidthPct || 6))
    }
    rowsMap.get(item.agent).push({
      ...item,
      startMs,
      endMs,
      leftPct,
      widthPct,
    })
  }

  // Always pin Coordinator at row 0 so top-down dispatch is visually obvious.
  const rows = [...rowsMap.entries()]
    .sort(([a], [b]) => {
      if (a === 'coordinator') return -1
      if (b === 'coordinator') return 1
      const ia = agentOrder.indexOf(a), ib = agentOrder.indexOf(b)
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
    })
    .map(([agent, bars]) => {
      const ordered = [...bars].sort((a, b) => a.seq - b.seq)
      const gapPct = 1.0
      for (let i = 1; i < ordered.length; i++) {
        const prev = ordered[i - 1]
        const cur = ordered[i]
        const minLeft = prev.leftPct + prev.widthPct + gapPct
        if (cur.leftPct < minLeft) {
          const maxLeft = Math.max(0, 100 - Math.min(cur.widthPct, 6))
          cur.leftPct = Math.min(minLeft, maxLeft)
          cur.widthPct = Math.max(5, Math.min(cur.widthPct, 100 - cur.leftPct))
        }
      }
      return { agent, bars: ordered }
    })

  const escalation = visible.find((item) => item.escalatedFrom || item.kind === 'escalation') ?? null
  const counterexamples = visible.filter((item) => item.kind === 'counterexample' || item.mismatch)
  const lane = visible.findLast((item) => item.lane && Object.hasOwn(LANE_LABELS, item.lane))?.lane
    ?? run?.coordinatorSummary?.lane
    ?? inferLane(run)
  const escalatedFrom = escalation?.escalatedFrom ?? run?.coordinatorSummary?.escalatedFrom ?? null
  const compiled = deriveCompiledWorkflow(run, visible, lane, escalatedFrom, counterexamples, t)
  // During time replay, restrict visible topology steps to those already started.
  const visibleSeqs = new Set(visible.map((e) => e.seq))
  const compiledWorkflow = time === null
    ? compiled
    : { ...compiled, steps: compiled.steps.filter((s) => visibleSeqs.has(s.seq)) }

  const coordinatorSummary = {
    shape: compiledWorkflow.shape,
    lane,
    escalatedFrom,
    activeStrategies: compiledWorkflow.activeStrategies,
    strategyReasons: compiledWorkflow.strategyReasons,
    reusedArtifacts: compiledWorkflow.reusedArtifacts,
    replanCount: compiledWorkflow.replans.length,
    counterexamples: counterexamples.length,
    totalSteps: compiledWorkflow.steps.length,
    roleCount: new Set(visible.map((e) => e.agent)).size,
    strategy: compiledWorkflow.strategyReasons[0] ?? '',
  }

  return {
    lane,
    escalatedFrom,
    synthesized: visible.length > 0 && visible.every((item) => item.synthesized),
    minTime,
    maxTime: useSequentialDurations ? minTime + effectiveSpan : rawMax,
    spanMs: effectiveSpan,
    totalTokens: hasTokens ? totalTokens : null,
    rows,
    entries: visible,
    counterexamples,
    compiledWorkflow,
    coordinatorSummary,
  }
}
