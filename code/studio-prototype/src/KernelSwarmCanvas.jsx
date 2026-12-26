import React, { useEffect, useMemo, useState } from 'react'
import {
  ArrowClockwise, CaretLeft, CaretRight, Pause, Play, ShieldCheck, Sparkle,
} from '@phosphor-icons/react'
import './kernel-swarm-canvas.css'

const AGENT_NODES = [
  { id: 'coordinator', label: ['协调者', 'Coordinator'], role: ['调度与路由', 'Router & Hub'], x: 340, y: 170, hub: true },
  { id: 'product-analyst', label: ['需求分析', 'Product Analyst'], role: ['澄清与方案', 'Clarify & Plan'], x: 115, y: 66 },
  { id: 'contract-author', label: ['规则起稿', 'Contract Author'], role: ['8元组契约', 'Contract Draft'], x: 565, y: 66 },
  { id: 'expectation-verifier', label: ['独立核验', 'Verifier'], role: ['反例质询', 'Critic & Checks'], x: 585, y: 185 },
  { id: 'preservation-guard', label: ['旧行为守护', 'Preservation'], role: ['回归保护', 'Frozen Guard'], x: 545, y: 292 },
  { id: 'ui-builder', label: ['原生界面', 'UI Builder'], role: ['DSL 渲染', 'Presentation (P)'], x: 135, y: 292 },
  { id: 'visual-critic', label: ['视觉审查', 'Visual Critic'], role: ['排版与约束', 'Visual Check'], x: 95, y: 185 },
]

const AGENT_BY_ID = new Map(AGENT_NODES.map((n) => [n.id, n]))

const TOPOLOGY_META = {
  direct: { zh: '直达单跳 (Direct)', en: 'Direct 1-Hop', tone: 'direct' },
  focused: { zh: '聚焦单模块 (Focused)', en: 'Focused Module', tone: 'focused' },
  boost_goal: { zh: '深度自愈 (Boost + Goal)', en: 'Boost + Goal Loop', tone: 'boost' },
  teamwork: { zh: '多模块并行 (Teamwork)', en: 'Multi-Module Teamwork', tone: 'teamwork' },
}

const KIND_LABELS = {
  route: ['路由分发', 'Route'],
  'scope-freeze': ['影响图冻结', 'Freeze Scope'],
  analysis: ['需求解析', 'Analyze'],
  clarify: ['追问对齐', 'Clarify'],
  draft: ['规则起稿', 'Draft Rules'],
  verify: ['独立核验', 'Verify'],
  counterexample: ['发现反例', 'Counterexample'],
  'peer-fix': ['定向自愈', 'Self-Heal Fix'],
  preserve: ['旧行为守护', 'Preserve Check'],
  ui: ['原生界面编译', 'Compile UI (P)'],
  escalation: ['动态升级重排', 'Escalate'],
  answer: ['直达作答', 'Direct Answer'],
}

function normalizeAgent(raw) {
  if (raw && AGENT_BY_ID.has(raw)) return raw
  return 'coordinator'
}

function buildSwarmSteps(run, turns) {
  const ledger = Array.isArray(run?.ledger) && run.ledger.length ? run.ledger : []
  if (ledger.length > 0) {
    return ledger.map((ev, idx) => ({
      id: ev.id || `ev-${idx}`,
      seq: idx + 1,
      agent: normalizeAgent(ev.agent),
      from: ev.agent === 'coordinator' ? 'coordinator' : (ev.kind === 'counterexample' ? 'expectation-verifier' : 'coordinator'),
      to: ev.kind === 'counterexample' ? 'contract-author' : normalizeAgent(ev.agent),
      kind: ev.kind || 'route',
      status: ev.status || 'completed',
      lane: ev.lane || run?.lane || 'lane-4-structural',
      edgeType: ev.edgeType || 'artifact',
      summary: ev.summary || '',
      reusedArtifacts: Array.isArray(ev.reusedArtifacts) ? ev.reusedArtifacts : [],
      tokens: ev.usage?.totalTokens ?? ev.usage?.tokens ?? null,
      ms: ev.durationMs ?? ev.ms ?? null,
    }))
  }
  // Fallback: derive animation steps from recorded run nodes when ledger is empty
  const nodes = Array.isArray(run?.nodes) ? run.nodes : []
  const stageToAgent = {
    productDraft: 'product-analyst',
    productReview: 'product-analyst',
    advice: 'product-analyst',
    intake: 'product-analyst',
    question: 'product-analyst',
    contract: 'contract-author',
    expectation: 'expectation-verifier',
    preserve: 'preservation-guard',
    ui: 'ui-builder',
    render: 'ui-builder',
    inspectView: 'visual-critic',
  }
  if (nodes.length > 0) {
    return nodes.map((n, idx) => {
      const ag = stageToAgent[n.stage] || 'coordinator'
      return {
        id: n.id || `node-${idx}`,
        seq: idx + 1,
        agent: ag,
        from: 'coordinator',
        to: ag,
        kind: n.stage || 'route',
        status: n.status || 'completed',
        lane: run?.lane || 'lane-4-structural',
        edgeType: n.status === 'failed' ? 'replan' : 'artifact',
        summary: `${n.stage} (${n.status || 'completed'})`,
        reusedArtifacts: [],
        tokens: n.tokens ?? null,
        ms: n.ms ?? null,
      }
    })
  }
  // Fallback for showcase turns without run trace yet
  const latestTurn = Array.isArray(turns) ? turns.at(-1) : null
  if (!latestTurn) return []
  return [
    {
      id: 'fallback-route',
      seq: 1,
      agent: 'coordinator',
      from: 'coordinator',
      to: 'coordinator',
      kind: 'route',
      status: 'completed',
      lane: latestTurn.result?.lane || 'lane-4-structural',
      edgeType: 'artifact',
      summary: latestTurn.text?.slice(0, 80) || 'Turn completed',
      reusedArtifacts: [],
      tokens: latestTurn.result?.trialWork?.knownTokens ?? null,
      ms: null,
    },
  ]
}

function edgePath(fromNode, toNode) {
  if (!fromNode || !toNode || fromNode.id === toNode.id) return null
  const mx = (fromNode.x + toNode.x) / 2
  const my = (fromNode.y + toNode.y) / 2
  const dx = toNode.x - fromNode.x
  const dy = toNode.y - fromNode.y
  // Slight gentle curve offset perpendicular to edge
  const cx = mx - dy * 0.14
  const cy = my + dx * 0.14
  return `M ${fromNode.x} ${fromNode.y} Q ${cx} ${cy} ${toNode.x} ${toNode.y}`
}

export function KernelSwarmCanvas({ run, turns, isLive = false, t }) {
  const steps = useMemo(() => buildSwarmSteps(run, turns), [run, turns])
  const [cursor, setCursor] = useState(() => Math.max(0, steps.length - 1))
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)

  // Reset cursor when switching runs
  useEffect(() => {
    setPlaying(false)
    setCursor(Math.max(0, steps.length - 1))
  }, [run?.id, steps.length])

  // Turn-by-turn animation loop
  useEffect(() => {
    if (!playing || steps.length <= 1) return undefined
    const intervalMs = Math.round(950 / speed)
    const timer = setInterval(() => {
      setCursor((prev) => {
        if (prev >= steps.length - 1) {
          setPlaying(false)
          return prev
        }
        return prev + 1
      })
    }, intervalMs)
    return () => clearInterval(timer)
  }, [playing, speed, steps.length])

  const visibleSteps = steps.slice(0, cursor + 1)
  const activeStep = steps[cursor] || null

  const topologyKey = run?.strategyDecision?.topology
    || (run?.lane === 'lane-0-qa' || run?.lane === 'lane-1-presentation' ? 'direct'
      : run?.strategyDecision?.activeStrategies?.includes('boost') ? 'boost_goal' : 'focused')
  const topo = TOPOLOGY_META[topologyKey] || TOPOLOGY_META.focused

  const frozenModules = useMemo(() => {
    const out = new Set()
    for (const s of visibleSteps) {
      for (const art of s.reusedArtifacts || []) {
        if (typeof art === 'string' && art.startsWith('frozen:')) {
          out.add(art.slice('frozen:'.length))
        }
      }
    }
    return [...out]
  }, [visibleSteps])

  // Compute node states up to cursor
  const nodeState = useMemo(() => {
    const map = new Map()
    for (const n of AGENT_NODES) {
      map.set(n.id, { status: 'idle', count: 0, active: false })
    }
    for (const s of visibleSteps) {
      const prev = map.get(s.agent) || { status: 'idle', count: 0, active: false }
      map.set(s.agent, {
        status: s.status === 'failed' ? 'failed' : s.status === 'clarifying' ? 'clarifying' : 'completed',
        count: prev.count + 1,
        active: false,
      })
    }
    if (activeStep) {
      const cur = map.get(activeStep.agent) || { status: 'completed', count: 1, active: true }
      map.set(activeStep.agent, { ...cur, active: true })
    }
    if (isLive) {
      const coord = map.get('coordinator')
      if (coord) map.set('coordinator', { ...coord, active: true, status: 'running' })
    }
    return map
  }, [visibleSteps, activeStep, isLive])

  // Deduplicated edges seen up to cursor
  const renderedEdges = useMemo(() => {
    const seen = new Map()
    for (const s of visibleSteps) {
      if (s.from === s.to) continue
      const key = `${s.from}->${s.to}`
      seen.set(key, {
        key,
        from: s.from,
        to: s.to,
        edgeType: s.edgeType,
        kind: s.kind,
        isCurrent: activeStep?.id === s.id,
      })
    }
    return [...seen.values()]
  }, [visibleSteps, activeStep])

  const startReplay = () => {
    if (steps.length <= 1) return
    if (cursor >= steps.length - 1) setCursor(0)
    setPlaying(true)
  }

  return (
    <div className="ks-wrap" data-testid="swarm-animation-canvas">
      <div className="ks-topbar">
        <div className="ks-badges">
          <span className="ks-topo-badge" data-tone={topo.tone}>
            <Sparkle size={13} weight="fill" aria-hidden="true" />
            {t(topo.zh, topo.en)}
          </span>
          {isLive && (
            <span className="ks-live-dot">
              <i />{t('实时协同中', 'Live Swarm')}
            </span>
          )}
          {frozenModules.length > 0 && (
            <span className="ks-frozen-badge" data-testid="swarm-frozen-shields">
              <ShieldCheck size={13} weight="fill" aria-hidden="true" />
              {t(`影响图冻结保护：${frozenModules.join('、')}`, `Frozen shield: ${frozenModules.join(', ')}`)}
            </span>
          )}
        </div>
        <div className="ks-controls">
          <button
            type="button"
            className="ks-btn"
            disabled={steps.length <= 1 || cursor <= 0}
            aria-label={t('上一步', 'Previous step')}
            onClick={() => { setPlaying(false); setCursor((c) => Math.max(0, c - 1)) }}
          >
            <CaretLeft size={14} />
          </button>
          <button
            type="button"
            className="ks-btn primary"
            data-testid="swarm-play-btn"
            disabled={steps.length <= 1}
            onClick={() => (playing ? setPlaying(false) : startReplay())}
          >
            {playing ? <Pause size={13} weight="fill" /> : <Play size={13} weight="fill" />}
            {playing ? t('暂停', 'Pause') : t('回放动效', 'Replay')}
          </button>
          <button
            type="button"
            className="ks-btn"
            disabled={steps.length <= 1 || cursor >= steps.length - 1}
            aria-label={t('下一步', 'Next step')}
            onClick={() => { setPlaying(false); setCursor((c) => Math.min(steps.length - 1, c + 1)) }}
          >
            <CaretRight size={14} />
          </button>
          <button
            type="button"
            className="ks-btn"
            title={t('切换播放倍速', 'Toggle speed')}
            onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
          >
            {speed}x
          </button>
          <button
            type="button"
            className="ks-btn"
            title={t('重头播放', 'Restart')}
            disabled={steps.length <= 1}
            onClick={() => { setCursor(0); setPlaying(true) }}
          >
            <ArrowClockwise size={13} />
          </button>
        </div>
      </div>

      <div className="ks-stage">
        <svg viewBox="0 0 680 355" className="ks-svg" role="img" aria-label={t('多 Agent 动态协作拓扑图', 'Multi-Agent Swarm Topology')}>
          <defs>
            <marker id="ks-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
            </marker>
            <marker id="ks-arrow-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
            </marker>
            <marker id="ks-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
            </marker>
            <marker id="ks-arrow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
            </marker>
          </defs>

          {/* Subtle ambient radial rings around Coordinator */}
          <circle cx="340" cy="170" r="88" className="ks-orbit" />
          <circle cx="340" cy="170" r="168" className="ks-orbit" />

          {/* Static ghost edges from hub to satellites */}
          {AGENT_NODES.filter((n) => !n.hub).map((sat) => {
            const d = edgePath(AGENT_BY_ID.get('coordinator'), sat)
            return <path key={`ghost-${sat.id}`} d={d} className="ks-edge-ghost" />
          })}

          {/* Animated active edges */}
          {renderedEdges.map((edge) => {
            const d = edgePath(AGENT_BY_ID.get(edge.from), AGENT_BY_ID.get(edge.to))
            if (!d) return null
            const tone = edge.kind === 'counterexample' ? 'challenge'
              : edge.edgeType === 'ambiguity' ? 'ambiguity'
                : edge.edgeType === 'guard' || edge.kind === 'peer-fix' ? 'heal'
                  : 'flow'
            const marker = tone === 'challenge' ? 'url(#ks-arrow-red)'
              : tone === 'ambiguity' ? 'url(#ks-arrow-amber)'
                : tone === 'heal' ? 'url(#ks-arrow-green)'
                  : 'url(#ks-arrow-blue)'
            return (
              <path
                key={edge.key}
                d={d}
                className={`ks-edge ks-edge-${tone}${edge.isCurrent ? ' is-current' : ''}`}
                markerEnd={marker}
              />
            )
          })}

          {/* Agent nodes */}
          {AGENT_NODES.map((node) => {
            const st = nodeState.get(node.id) || { status: 'idle', count: 0, active: false }
            const r = node.hub ? 34 : 26
            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                className={`ks-node is-${st.status}${st.active ? ' is-active' : ''}${node.hub ? ' is-hub' : ''}`}
              >
                {st.active && <circle r={r + 10} className="ks-pulse-ring" />}
                <circle r={r} className="ks-node-bg" />
                {st.count > 0 && (
                  <g transform={`translate(${r - 4}, ${-r + 4})`}>
                    <circle r="9" className="ks-count-pill" />
                    <text textAnchor="middle" dy="3.5" className="ks-count-text">{st.count}</text>
                  </g>
                )}
                <text textAnchor="middle" dy="-2" className="ks-node-title">{t(...node.label)}</text>
                <text textAnchor="middle" dy="12" className="ks-node-sub">{t(...node.role)}</text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* Step scrubber + active step callout */}
      <div className="ks-timeline">
        <div className="ks-scrubber">
          <span>{steps.length ? `${cursor + 1} / ${steps.length}` : '0 / 0'}</span>
          <input
            type="range"
            min={0}
            max={Math.max(0, steps.length - 1)}
            value={Math.min(cursor, Math.max(0, steps.length - 1))}
            disabled={steps.length <= 1}
            aria-label={t('协作步骤进度', 'Collaboration step timeline')}
            onChange={(e) => {
              setPlaying(false)
              setCursor(Number(e.target.value))
            }}
          />
        </div>
        {activeStep ? (
          <div className="ks-step-detail">
            <b>{t(...(AGENT_BY_ID.get(activeStep.agent)?.label || ['协调者', 'Coordinator']))}</b>
            <span className="ks-kind-pill">
              {KIND_LABELS[activeStep.kind] ? t(...KIND_LABELS[activeStep.kind]) : activeStep.kind}
            </span>
            <p>{activeStep.summary || t('已执行该阶段任务。', 'Executed stage task.')}</p>
            {(activeStep.ms != null || activeStep.tokens != null) && (
              <small>
                {activeStep.ms != null ? `${(activeStep.ms / 1000).toFixed(2)}s` : ''}
                {activeStep.ms != null && activeStep.tokens != null ? ' · ' : ''}
                {activeStep.tokens != null ? `${activeStep.tokens} tok` : ''}
              </small>
            )}
          </div>
        ) : (
          <p className="ks-empty">{t('发起一次需求对话后，这里将动态展示多 Agent 协作轨迹。', 'Start a turn to visualize live multi-agent collaboration here.')}</p>
        )}
      </div>
    </div>
  )
}
