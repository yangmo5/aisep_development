import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowClockwise, ArrowUpRight, CaretLeft, CaretRight, ClockCounterClockwise,
  Cpu, FlowArrow, GearSix, Kanban, LinkSimple, Pause, Play, Pulse, Rows, Sparkle, UsersThree, Wrench,
} from '@phosphor-icons/react'
import { KernelSwarmCanvas } from './KernelSwarmCanvas.jsx'
import {
  activeRun, collaborationEdges, collaborationHistory, collaborationLayout, collaborationRequestId, collaborationStage,
  eventKind, findCollaborationEntry, overlappingTasks, recordedDecision, recordedNodes, replayTimes,
  resolveCollaborationRequestIds, timeOf,
} from './kernel-collaboration.mjs'
import { buildSwimlane, inferLane, LANE_LABELS } from './kernel-swimlane.mjs'
import { KernelWorkflowHeader, KernelSwimlane } from './KernelSwimlane.jsx'
import { useCollaboration } from './useCollaboration.js'
import './kernel-collaboration.css'

const statuses = {
  pending: ['待执行', 'Pending'],
  running: ['执行中', 'Running'],
  completed: ['已完成', 'Completed'],
  failed: ['失败', 'Failed'],
  blocked: ['受阻', 'Blocked'],
  waiting: ['等待中', 'Waiting'],
  reused: ['已复用', 'Reused'],
  superseded: ['已替代', 'Superseded'],
}
const executors = {
  model: { name: ['模型', 'Model'], Icon: Cpu },
  kernel: { name: ['Kernel 程序', 'Kernel program'], short: ['程序', 'Program'], Icon: GearSix },
  tool: { name: ['工具', 'Tool'], Icon: Wrench },
}
const modes = {
  live: ['实际运行', 'Live run'],
  simulated: ['模拟运行', 'Simulated run'],
  local: ['本地运行', 'Local run'],
}
const routes = {
  direct: ['直达', 'Direct'],
  delegate: ['委托', 'Delegation'],
  graph: ['按依赖执行', 'Dependency plan'],
  clarify: ['等待澄清', 'Clarification'],
}
const planSources = {
  kernel: ['默认安排', 'Default plan'],
  model: ['模型建议', 'Model proposal'],
}
const methods = {
  explore: ['先试用', 'Explore'],
  contract: ['契约先行', 'Contract first'],
  migration: ['迁移与对账', 'Migrate and reconcile'],
}
const reasons = {
  DIRECT_RESULT: ['当前资料已足够直接给出结果', 'The available evidence was enough to answer directly'],
  LOCAL_CHANGE: ['改动局部处理，沿用其他已确认内容', 'A targeted change keeps the rest of the accepted work'],
  INDEPENDENT_CHECK: ['需要独立核对业务结果', 'The business outcome needs an independent check'],
  OPEN_DECISION: ['等用户决定影响业务结果的选项', 'A business choice needs a user decision'],
  DELIVERY_CONFIRMED: ['收到现有流程的导出确认', 'The existing workflow received export confirmation'],
  PARALLEL_CHECK: ['独立检查与制页可同时开展', 'Independent checks and page work can proceed together'],
  AFTER_CHECK: ['基于已完成的核验继续', 'Continue from the completed verification'],
  VIEW_REVISED: ['根据检查结果修订界面', 'Revise the interface based on check results'],
  STYLE_FALLBACK: ['局部样式未通过，调整制页方式', 'The targeted style change needed a different page approach'],
  CONTRACT_GAPS: ['当前契约仍有缺项', 'The contract still has gaps'],
  VERIFY_THEN_VIEW: ['先核验业务规则，再生成页面', 'Verify behavior before building the page'],
  VERIFY_AND_VIEW: ['核验规则和制页同时开展', 'Verify behavior and build the page in parallel'],
  VIEW_DELEGATED: ['交由界面生成任务完成', 'Hand the change to page generation'],
  STYLE_REPLAN: ['局部样式方案未通过，重新安排制页', 'Replan page work after the style change failed checks'],
  CONTRACT_REALIGNED: ['业务契约更新后重新核对相关工作', 'Recheck affected work after updating the contract'],
  VIEW_REPLAN: ['根据检查结果重新安排制页', 'Replan page work based on the check results'],
  DELIVERY_TARGET_UNKNOWN: ['交付目标需要核实', 'The delivery target needs verification'],
  DELIVERY_CHECK_NEW_INSTALL: ['核对应用能否首次安装和使用', 'Check whether the app can be installed and used from scratch'],
  DELIVERY_MIGRATION_REQUIRED: ['先核对已有数据的迁移条件', 'Check migration conditions for the existing data'],
}
const scopes = {
  answer: ['答复', 'Answer'], style: ['样式', 'Appearance'], view: ['页面', 'Page'],
  contract: ['业务契约', 'Contract'], rules: ['业务规则', 'Rules'], verification: ['独立核验', 'Independent verification'],
  data: ['数据', 'Data'], release: ['交付包', 'Release package'], clarification: ['澄清', 'Clarification'],
  gaps: ['契约缺项', 'Contract gaps'], bindings: ['操作绑定', 'Action bindings'],
  entities: ['业务对象', 'Entities'], commands: ['业务动作', 'Commands'], queries: ['业务查询', 'Queries'],
  invariants: ['通用约束', 'Invariants'], scenarios: ['业务场景', 'Scenarios'],
}
const tabs = [
  ['swarm', Sparkle, '多 Agent 动效', 'Swarm Animation'],
  ['swimlane', Rows, '动态工作流', 'Dynamic Workflow'],
  ['graph', FlowArrow, '依赖图与明细', 'Graph & Details'],
]
const eventNames = {
  start: ['开始执行', 'Started'],
  end: ['结束执行', 'Finished'],
  pending: ['登记任务', 'Task registered'],
  superseded: ['结果已替代', 'Result superseded'],
  'run-start': ['本轮开始', 'Run started'],
  'run-end': ['本轮结束', 'Run finished'],
  decision: ['执行安排', 'Execution decision'],
}
const runName = (run, t) => run.kind === 'delivery' ? t('应用交付', 'App delivery') : t('需求轮次', 'Request turn')
const named = (labels, value, t) => Object.hasOwn(labels, value) ? t(...labels[value]) : value
const stage = (node, t) => node.label || collaborationStage(node.stage, t)

function useFormats(t) {
  const locale = t('zh-CN', 'en-US')
  return useMemo(() => ({
    number: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
    short: new Intl.DateTimeFormat(locale, { hourCycle: 'h23', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    time: new Intl.DateTimeFormat(locale, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    precise: new Intl.DateTimeFormat(locale, {
      hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
    }),
  }), [locale])
}

function RecordedTime({ value, formats }) {
  const at = timeOf(value)
  return Number.isFinite(at) ? <time dateTime={value} title={value}>{formats.time.format(at)}</time> : null
}

function durationLabel(ms, t, formats) {
  if (ms < 1000) return `${formats.number.format(ms)} ms`
  if (ms < 60_000) return t(`${formats.number.format(ms / 1000)} 秒`, `${formats.number.format(ms / 1000)} s`)
  const minutes = formats.number.format(Math.floor(ms / 60_000))
  const seconds = formats.number.format(Math.floor(ms / 1000) % 60)
  return t(`${minutes} 分 ${seconds} 秒`, `${minutes} min ${seconds} s`)
}

function ElapsedTime({ started, time, visible, t, formats }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (time !== null || !visible) return
    const update = () => setNow(Date.now())
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [started, time, visible])
  const elapsed = Math.max(0, (time ?? now) - started)
  const label = time === null && elapsed < 1000
    ? t('不到 1 秒', '< 1 s')
    : durationLabel(time === null ? Math.floor(elapsed / 1000) * 1000 : elapsed, t, formats)
  return <span className="collab-elapsed">{label}</span>
}

function Status({ value, t }) {
  const known = Object.hasOwn(statuses, value)
  return <span className="collab-status" data-status={known ? value : undefined}>
    <span aria-hidden="true" />{known ? t(...statuses[value]) : t('未记录', 'Unrecorded')}
  </span>
}

function NodeButton({ node, selected, onSelect, t, graph, style, overlaps }) {
  const { Icon = GearSix, name, short } = executors[node.executor] ?? {}
  const label = stage(node, t)
  return <button type="button" className="collab-node" style={style} title={label}
    data-graph-node={graph ? node.id : undefined}
    data-status={node.status} aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>
    <Icon size={17} aria-hidden="true" className="collab-node-icon" />
    <span className="collab-node-text">
      <strong>{label}</strong>
      <span className="collab-node-meta">
        {name && <span>{t(...(short ?? name))}</span>}
        <Status value={node.status} t={t} />
        {overlaps && <span className="collab-overlap" role="img" title={t('执行时间有重叠', 'Execution overlaps another task')}
          aria-label={t('执行时间有重叠', 'Execution overlaps another task')} />}
      </span>
    </span>
  </button>
}

function Graph({ nodes, edges, selected, onSelect, t, overlap }) {
  const host = useRef(null)
  const edgeId = useId()
  const [width, setWidth] = useState(470)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width)
    })
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])
  const { positions, paths, height } = useMemo(() => collaborationLayout(nodes, edges, width), [nodes, edges, width])
  const selectedBox = positions.get(selected)
  useEffect(() => {
    const viewport = host.current
    if (!selectedBox || !viewport?.clientHeight) return
    const { y, height } = selectedBox
    if (y < viewport.scrollTop) viewport.scrollTop = y - 5
    else if (y + height > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = y + height + 5 - viewport.clientHeight
  }, [selected, selectedBox?.y, selectedBox?.height])
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const showLegend = nodes.length > 1
  return <div className="collab-graph" data-multiple={showLegend}>
    <div ref={host} className="collab-graph-scroll" role="region" tabIndex={0}
      aria-label={t('任务依赖图', 'Task dependency graph')}>
      <div className="collab-canvas" style={{ height }}>
        <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
          <defs>
            <marker id={edgeId} markerWidth="7" markerHeight="8" refX="6" refY="4" orient="auto">
              <path d="M 1 1 L 6 4 L 1 7" fill="none" stroke="context-stroke" />
            </marker>
          </defs>
          {[...paths].sort((a, b) =>
            Number(a.from === selected || a.to === selected) - Number(b.from === selected || b.to === selected),
          ).map(({ from, to, kind, d }) =>
            <path key={JSON.stringify([from, to])} fill="none" d={d}
              markerEnd={`url(#${edgeId})`} data-edge={kind}
              data-from={from} data-to={to}
              className={from === selected || to === selected ? 'collab-edge-selected' : undefined} />)}
        </svg>
        {[...positions].map(([id, { x, y, width, height }]) =>
          <NodeButton key={id} node={byId.get(id)} graph overlaps={overlap.has(id)} {...{ selected, onSelect, t }}
            style={{ left: x, top: y, width, height }} />)}
      </div>
    </div>
    {showLegend && <div className="collab-legend">
      {edges.some((edge) => edge.kind === 'dependency') && <span><i aria-hidden="true" />{t('前置依赖', 'Dependency')}</span>}
      {edges.some((edge) => edge.kind === 'call') && <span><i aria-hidden="true" data-call />{t('调用归属', 'Child call')}</span>}
      {overlap.size > 0 && <span><i className="collab-overlap" aria-hidden="true" />{t('同时执行', 'Time overlap')}</span>}
      <small>{t(`${nodes.length} 个任务节点`, `${nodes.length} tasks`)}</small>
    </div>}
  </div>
}

const lanes = [
  [['pending', 'waiting'], '待办', 'To do'],
  [['running'], '进行中', 'In progress'],
  [['completed', 'reused'], '完成', 'Done'],
  [['blocked', 'failed', 'superseded'], '例外', 'Exceptions'],
]

function Board({ nodes, selected, onSelect, t }) {
  const other = nodes.filter((node) => !Object.hasOwn(statuses, node.status))
  return <div className="collab-board" aria-label={t('任务看板', 'Task board')}>
    {lanes.map(([statuses, zh, en]) => {
      const lane = nodes.filter((node) => statuses.includes(node.status))
      return <section key={en} className="collab-lane">
        <h4>{t(zh, en)} <span>{lane.length}</span></h4>
        {lane.map((node) => <NodeButton key={node.id} {...{ node, selected, onSelect, t }} />)}
      </section>
    })}
    {!!other.length && <section className="collab-lane">
      <h4>{t('状态未记录', 'Missing status')}</h4>
      {other.map((node) => <NodeButton key={node.id} {...{ node, selected, onSelect, t }} />)}
    </section>}
  </div>
}

function Members({ nodes, selected, onSelect, t }) {
  return <div className="collab-members" aria-label={t('执行者', 'Executors')}>
    {Object.entries(executors).map(([executor, { Icon, name }]) => {
      const tasks = nodes.filter((node) => node.executor === executor)
      if (!tasks.length) return null
      const models = [...new Set(tasks.map((node) => node.model).filter(Boolean))]
      return <section key={executor} className="collab-member">
        <header>
          <Icon size={18} aria-hidden="true" />
          <h4>{t(...name)}</h4>
          {!!models.length && <span>{models.join(' · ')}</span>}
        </header>
        <div>{tasks.map((node) => <NodeButton key={node.id} {...{ node, selected, onSelect, t }} />)}</div>
      </section>
    })}
  </div>
}

function Activity({ events, nodes, selected, onSelect, t, formats }) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]))
  if (!events.length) return <p className="collab-empty">{t('此处还没有事件。', 'No events at this point.')}</p>
  return <ol className="collab-events">
    {events.map((event, index) => {
      const node = nodeMap.get(event.nodeId)
      const kind = event.status === 'superseded' ? 'superseded' : eventKind(event.type)
      const label = named(eventNames, kind, t)
      const message = kind === 'decision' ? decisionMessage(event, t)
        : kind === 'end' ? named(statuses, event.status ?? event.message, t) : event.message
      return <li key={index}>
        <RecordedTime value={event.at} formats={formats} />
        <div>
          <div className="collab-event-title">
            <strong>{label}</strong>
            {kind === 'decision' && Object.hasOwn(planSources, event.source) &&
              <span className="collab-event-source">{named(planSources, event.source, t)}</span>}
            {node ? <button type="button" aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>
              {stage(node, t)}
            </button> : event.nodeId && <code>{event.nodeId}</code>}
          </div>
          {message && <p>{message}</p>}
          {event.code && <code>{event.code}</code>}
        </div>
      </li>
    })}
  </ol>
}

function decisionMessage(decision, t) {
  const fields = [named(routes, decision.route, t), named(methods, decision.method, t), named(reasons, decision.reason, t)].filter(Boolean)
  if (fields.length) return fields.join(' · ')
  return decision.message?.split(' / ').map((part) =>
    named(reasons, named(methods, named(routes, part, t), t), t),
  ).join(' · ')
}

function NodeInspector({ node, nodes, events, onSelect, t, formats, overlap, showEvents, time, visible }) {
  if (!node) return null
  const taskEvents = events.filter((event) => event.nodeId === node.id)
  const start = taskEvents.findLast((event) => eventKind(event.type) === 'start')
  const startTime = start?.at ?? node.startedAt
  const started = timeOf(startTime)
  const finished = timeOf(node.finishedAt)
  const known = new Map(nodes.map((item) => [item.id, item]))
  const dependencies = Array.isArray(node.dependsOn) ? node.dependsOn : []
  const elapsed = node.ms ?? (finished - started)
  const inProgress = node.status === 'running'
  const model = node.executor === 'model'
  const hadResult = ['completed', 'reused'].includes(node.status) || (node.status === 'superseded' &&
    taskEvents.some((event) => eventKind(event.type) === 'end' && ['completed', 'reused'].includes(event.status ?? event.message)))
  const artifact = node.artifact && (inProgress ? t('生成中', 'In progress') : hadResult && <code>{node.artifact}</code>)
  const tokens = Number.isFinite(node.tokens) && node.tokens >= 0 ? `${formats.number.format(node.tokens)} tokens`
    : node.tokens === null && !inProgress ? t('未记录', 'Unrecorded') : null
  const facts = [
    [t('执行者', 'Executor'), executors[node.executor] && t(...executors[node.executor].name)],
    [t('触发记录', 'Start record'), start?.message || (Number.isFinite(started) && <RecordedTime value={startTime} formats={formats} />)],
    inProgress && Number.isFinite(started) ? [t('已用时', 'Elapsed'), <ElapsedTime {...{ started, time, visible, t, formats }} />]
      : [t('耗时', 'Duration'), Number.isFinite(elapsed) && elapsed >= 0 && durationLabel(elapsed, t, formats)],
    [t('用量', 'Usage'), model && tokens],
    [t('模型', 'Model'), model && node.model],
    [t('推理档位', 'Effort'), model && named({ low: ['低', 'Low'], high: ['高', 'High'] }, node.effort, t)],
    [t('结束时间', 'Finished at'), Number.isFinite(finished) && <RecordedTime value={node.finishedAt} formats={formats} />],
  ].filter(([, value]) => value)
  function related(id) {
    return known.has(id) ? <button type="button" onClick={() => onSelect(id)}>{stage(known.get(id), t)}<ArrowUpRight size={12} aria-hidden="true" /></button>
      : <code>{id}</code>
  }
  return <aside className="collab-inspector" aria-label={t('节点详情', 'Task details')}>
    <header>
      <h3>{stage(node, t)}</h3>
      <Status value={node.status} t={t} />
    </header>
    <dl className="collab-facts">
      {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <dl className="collab-evidence">
      {artifact && <div><dt>{t('产物', 'Artifact')}</dt><dd>{artifact}</dd></div>}
      {dependencies.length > 0 && <div><dt>{t('前置', 'Depends on')}</dt><dd>
        {[...new Set(dependencies)].map((id) => <React.Fragment key={id}>{related(id)}</React.Fragment>)}
      </dd></div>}
      {node.parentId && <div><dt>{t('父调用', 'Parent task')}</dt><dd>{related(node.parentId)}</dd></div>}
      {overlap.has(node.id) && <div><dt>{t('同时执行', 'Overlapped')}</dt><dd>
        {overlap.get(node.id).map((id) => <React.Fragment key={id}>{related(id)}</React.Fragment>)}
      </dd></div>}
      {node.code && <div><dt>{t('诊断', 'Diagnostic')}</dt><dd><code>{node.code}</code></dd></div>}
    </dl>
    <details className="collab-id">
      <summary>{t('节点编号', 'Task ID')}</summary><code>{node.id}</code>
    </details>
    {!!taskEvents.length && <button className="collab-event-link"
      type="button" onClick={() => showEvents(node.id)}>{t('定位节点动态', 'Find task events')}<ArrowUpRight size={12} aria-hidden="true" /></button>}
  </aside>
}

function Playback({ times, time, setTime, visible, t, formats }) {
  const [playing, play] = useState(false)
  const current = time === null ? times.length : Math.max(0, times.findLastIndex((at) => at <= time))
  const label = time === null ? t('最新状态', 'Latest') : formats.precise.format(time)
  useEffect(() => {
    if (!visible) play(false)
    if (!visible || !playing) return
    if (current + 1 >= times.length) {
      play(false)
      return
    }
    const timer = setTimeout(() => setTime(times[current + 1]), 750)
    return () => clearTimeout(timer)
  }, [visible, playing, current, times, setTime])
  if (!times.length) return null
  function change(index) {
    play(false)
    setTime(times[index] ?? null)
  }
  function togglePlayback() {
    if (playing) return play(false)
    if (current >= times.length - 1) setTime(times[0])
    play(true)
  }
  const playbackLabel = playing ? t('暂停回放', 'Pause replay') : t('播放回放', 'Play replay')
  const before = t('上一个时间点', 'Previous time')
  const next = t('下一个时间点', 'Next time')
  return <div className="collab-playback" role="group" aria-label={t('时间回放', 'Timeline replay')}>
    <button type="button" aria-label={playbackLabel} title={playbackLabel} onClick={togglePlayback}>
      {playing ? <Pause size={15} weight="fill" /> : <Play size={15} weight="fill" />}
    </button>
    <button type="button" aria-label={before} title={before} disabled={current === 0} onClick={() => change(current - 1)}>
      <CaretLeft size={14} />
    </button>
    <input type="range" min="0" max={times.length} value={current} aria-label={t('回放时间', 'Replay time')}
      aria-valuetext={label} onChange={(event) => change(+event.target.value)} />
    <button type="button" aria-label={next} title={next} disabled={time === null} onClick={() => change(current + 1)}>
      <CaretRight size={14} />
    </button>
    <button type="button" className="collab-playback-latest" disabled={time === null}
      title={t('回到最新状态', 'Return to latest')} onClick={() => change(times.length)}>{label}</button>
  </div>
}

function RunDetails({ decision, t, canLocate, locate }) {
  const items = [
    [t('执行方式', 'Route'), named(routes, decision?.route, t)],
    [t('开发方法', 'Method'), named(methods, decision?.method, t)],
    [t('依据', 'Reason'), named(reasons, decision?.reason, t) ||
      (!decision?.route && !decision?.method && decision && decisionMessage(decision, t))],
    [t('目标', 'Targets'), (decision?.targets ?? []).map((value) => named(scopes, value, t)).join(' · ')],
    [t('保留项', 'Preserve'), (decision?.preserve ?? []).map((value) => named(scopes, value, t)).join(' · ')],
  ].filter(([, value]) => value)
  if (!items.length && !canLocate) return null
  return <details className="collab-run-details">
    <summary>{t('本轮依据', 'Run evidence')}</summary>
    {!!items.length && <dl>{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {canLocate && <button type="button" onClick={locate}>{t('查看同轮原话', 'Open original request')}<ArrowUpRight size={13} aria-hidden="true" /></button>}
  </details>
}

function RunWorkspace({ run, turns, t, formats, canLocate, locate, visible }) {
  const ledger = Array.isArray(run.ledger) && run.ledger.length ? run.ledger
    : Array.isArray(run.blackboard) && run.blackboard.length ? run.blackboard : []
  const hasLiveLedger = ledger.some((e) => !e.synthesized)
  const [userPickedMode, setUserPickedMode] = useState(false)
  const autoSwitchedRef = useRef(hasLiveLedger)
  const [mode, setMode] = useState('swarm')
  const [selected, onSelect] = useState(null)
  const [time, setTime] = useState(null)
  const [eventFilter, setEventFilter] = useState(null)
  const [activityOpen, setActivityOpen] = useState(false)
  const [selectedSeq, setSelectedSeq] = useState(null)
  // Keep Swarm Animation as primary default view; don't yank users away from it.
  useEffect(() => {
    if (!userPickedMode && !autoSwitchedRef.current && hasLiveLedger) {
      autoSwitchedRef.current = true
    }
  }, [userPickedMode, hasLiveLedger])
  const chooseMode = (next) => {
    setUserPickedMode(true)
    setMode(next)
  }
  const [allEvents, times] = useMemo(() => [
    [...run.events].reverse().sort((a, b) => (timeOf(b.at) || 0) - (timeOf(a.at) || 0)),
    replayTimes(run.events),
  ], [run.events])
  const nodes = useMemo(() => recordedNodes(run, time), [run, time])
  const edges = useMemo(() => collaborationEdges(nodes), [nodes])
  const events = time === null ? allEvents : allEvents.filter((event) => timeOf(event.at) <= time)
  const overlap = useMemo(() => overlappingTasks(nodes, time ?? times.at(-1)), [nodes, time, times])
  const decision = recordedDecision(run, time)
  const swimlaneModel = useMemo(() => buildSwimlane(run, time, t), [run, time, t])
  const lane = swimlaneModel.lane ?? inferLane(run)
  const node = nodes.find((item) => item.id === selected) ??
    nodes.find((item) => item.status === 'running') ?? nodes[0]
  const selectedId = node?.id
  const shared = { nodes, selected: selectedId, onSelect, t }
  const handleSelectSeq = (seq) => {
    setSelectedSeq(seq)
    if (seq != null) {
      const target = swimlaneModel.entries.find((e) => e.seq === seq)
      if (target?.nodeId) onSelect(target.nodeId)
    }
  }
  return <>
    <div className="collab-run">
      <div className="collab-run-meta">
        <strong>{runName(run, t)}</strong>
        {time === null && <Status value={run.status} t={t} />}
        {Object.hasOwn(LANE_LABELS, lane) && <span className="collab-plan-source">{t(...LANE_LABELS[lane])}</span>}
        {run.mode && <span>{named(modes, run.mode, t)}</span>}
        {decision?.route && <span>{named(routes, decision.route, t)}</span>}
        {Object.hasOwn(planSources, decision?.source) && <span className="collab-plan-source">{named(planSources, decision.source, t)}</span>}
        {time !== null && <span>{t('历史回放', 'Replay')}</span>}
      </div>
      <RunDetails {...{ decision, t, locate }} canLocate={time === null && canLocate} />
    </div>
    <div className="collab-views" role="group" aria-label={t('协作视角', 'Collaboration views')}>
      {tabs.map(([id, Icon, zh, en]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => chooseMode(id)}>
        <Icon size={16} aria-hidden="true" />{t(zh, en)}
      </button>)}
    </div>
    {mode === 'swimlane' ? (
      <KernelWorkflowHeader model={swimlaneModel} t={t} selectedSeq={selectedSeq} onSelectSeq={handleSelectSeq} />
    ) : (
      <KernelWorkflowHeader compact model={swimlaneModel} t={t} onOpenWorkflow={() => chooseMode('swimlane')} />
    )}
    <div className="collab-layout" data-has-inspector={mode === 'graph' && Boolean(node)}>
      <div className="collab-primary">
        {mode === 'swarm' ? (
          <KernelSwarmCanvas run={run} turns={turns} isLive={activeRun(run)} t={t} />
        ) : mode === 'swimlane' ? (
          <KernelSwimlane
            run={run}
            time={time}
            t={t}
            model={swimlaneModel}
            showHeader={false}
            selectedSeq={selectedSeq}
            onSelectSeq={handleSelectSeq}
            onSelectNode={onSelect}
            onInspectNode={(id) => { onSelect(id); chooseMode('graph') }}
          />
        ) : (
          <>
            {!nodes.length ? <p className="collab-empty">{t('此处还没有任务节点。', 'No tasks at this point.')}</p>
              : <Graph {...shared} {...{ edges, overlap }} />}
            {!!nodes.length && (
              <div className="collab-disclosures">
                <details className="collab-disclosure">
                  <summary><Kanban size={14} aria-hidden="true" />{t('任务看板', 'Task board')}</summary>
                  <Board {...shared} />
                </details>
                <details className="collab-disclosure">
                  <summary><UsersThree size={14} aria-hidden="true" />{t('执行成员', 'Executors')}</summary>
                  <Members {...shared} />
                </details>
                <details
                  className="collab-disclosure"
                  open={activityOpen || Boolean(eventFilter) || undefined}
                  onToggle={(e) => setActivityOpen(e.currentTarget.open)}
                >
                  <summary><Pulse size={14} aria-hidden="true" />{t('事件动态', 'Activity timeline')}</summary>
                  {eventFilter && <button className="collab-event-link" type="button" onClick={() => setEventFilter(null)}>
                    {t('查看全部动态', 'Show all activity')}
                  </button>}
                  <Activity {...shared} events={eventFilter ? events.filter((event) => event.nodeId === eventFilter) : events} formats={formats} />
                </details>
              </div>
            )}
          </>
        )}
        <Playback {...{ times, time, setTime, t, formats, visible }} />
      </div>
      {mode === 'graph' && (
        <NodeInspector {...{ node, nodes, events, onSelect, t, formats, overlap, time, visible }}
          showEvents={(id) => { setEventFilter(id); setActivityOpen(true); chooseMode('graph') }} />
      )}
    </div>
  </>
}

function Archive({ turn, t, formats, locate, visible }) {
  const [time, setTime] = useState(null)
  const { workSteps } = turn
  const times = useMemo(() => replayTimes(workSteps), [workSteps])
  return <>
    <div className="collab-run collab-archive">
      <div>
        <h3>{t('历史阶段', 'Archived stages')}</h3>
        <p>{t('归档只记录阶段，无法判断并行或依赖。', 'This archive cannot establish concurrency or dependencies.')}</p>
      </div>
      <button type="button" onClick={locate}>{t('查看同轮原话', 'Open original request')}<ArrowUpRight size={13} aria-hidden="true" /></button>
    </div>
    <ol className="collab-events collab-archive-events">
      {workSteps.filter((step) => step.key && (time === null || timeOf(step.at) <= time)).map((step, index) => <li key={index}>
        <RecordedTime value={step.at} formats={formats} />
        <div><strong>{collaborationStage(step.key, t)}</strong></div>
      </li>)}
    </ol>
    <Playback {...{ times, time, setTime, t, formats, visible }} />
  </>
}

export function KernelCollaboration({ model, t, projectId, initialRunId, focus, navigate, visible, flight, revision, exporting, notify }) {
  const { runs, loading, error, reload } = useCollaboration(projectId, visible, flight, revision, exporting)
  const requested = focus?.requestId
  const [choice, setChoice] = useState(() => ({ requested, key: initialRunId ? `run:${initialRunId}` : null }))
  const formats = useFormats(t)
  const history = useMemo(() => loading ? [] : collaborationHistory(runs, model.turns), [loading, runs, model.turns])
  const requestedIds = useMemo(
    () => new Set(resolveCollaborationRequestIds(requested, model.kernel, model.turns)),
    [requested, model.kernel, model.turns],
  )
  const latest = history.find(({ run }) => run && activeRun(run)) ?? history[0]
  const picked = history.find(({ key }) => key === choice.key)
  const sameContext = choice.requested === requested
  const selected = sameContext || (requested && requestedIds.has(collaborationRequestId(picked))) ? picked : undefined
  const scoped = !!requested && !(sameContext && choice.key === '')
  const entry = selected ?? (scoped ? findCollaborationEntry(history, requested, model.kernel, model.turns) : latest)
  const missingLabel = t('这一轮暂无运行记录', 'No run recorded for this request')
  useEffect(() => {
    if (!loading && !error && (!sameContext || (choice.key && !selected))) {
      setChoice({ requested, key: selected?.key ?? null })
    }
  }, [loading, error, sameContext, choice.key, requested, selected])
  function describe({ at, run, turn }) {
    const time = timeOf(at)
    return [
      Number.isFinite(time) && formats.short.format(time),
      run ? runName(run, t) : t('历史阶段', 'Archived stages'),
      run?.status && named(statuses, run.status, t),
      turn?.status === 'blocked' && t('受阻', 'Blocked'),
    ].filter(Boolean).join(' · ')
  }
  const requestId = entry?.run?.requestId ?? entry?.turn?.requestId
  const canLocate = !!requestId && model.turns.some((turn) => turn.requestId === requestId)
  const locate = () => navigate('understanding', {
    requestId, kind: undefined, id: undefined, file: undefined, path: undefined,
  })
  const copyLabel = t('复制协作链接', 'Copy collaboration link')
  async function copyLink() {
    const url = new URL(location.pathname, location.origin)
    url.searchParams.set('project', projectId)
    url.searchParams.set('view', 'collaboration')
    if (entry?.run) url.searchParams.set('run', entry.run.id)
    else if (entry?.turn?.requestId) url.searchParams.set('request', entry.turn.requestId)
    try {
      await navigator.clipboard.writeText(url.href)
      notify(t('已复制协作链接', 'Collaboration link copied'))
    } catch {
      notify(t('无法复制协作链接', 'Could not copy the collaboration link'))
    }
  }
  return <section className="collab" aria-label={t('协作记录', 'Collaboration records')}>
    <header className="collab-heading">
      <h2>{t('任务编排', 'Orchestration')}</h2>
      {projectId && <div>
        {!!history.length && <label className="collab-history">
          <ClockCounterClockwise size={16} aria-hidden="true" />
          <select aria-label={t('运行记录', 'Run history')}
            value={selected?.key ?? (scoped ? entry?.key ?? 'unrecorded' : '')}
            onChange={(event) => setChoice({ requested, key: event.target.value })}>
            {scoped && !entry && <option value="unrecorded" disabled>{missingLabel}</option>}
            <option value="">{t('跟随当前', 'Follow current')} · {describe(latest)}</option>
            {history.map((item) => <option value={item.key} key={item.key}>{describe(item)}</option>)}
          </select>
        </label>}
        <button type="button" className="collab-header-action" onClick={copyLink} aria-label={copyLabel} title={copyLabel}
          disabled={scoped && !entry}>
          <LinkSimple size={16} aria-hidden="true" />
        </button>
        <button type="button" className="collab-header-action" onClick={reload}
          aria-label={t('刷新协作记录', 'Refresh collaboration records')} title={t('刷新协作记录', 'Refresh collaboration records')}>
          <ArrowClockwise size={16} aria-hidden="true" />
        </button>
      </div>}
    </header>
    {error && <p className="collab-read-error" role="status">{t('无法读取协作记录，可用刷新重试。', 'Could not load collaboration records. Refresh to retry.')}</p>}
    {entry?.run ? <RunWorkspace key={entry.key} run={entry.run} turns={model.turns} {...{ t, formats, canLocate, locate, visible }} />
      : entry?.turn ? (
        <>
          <KernelSwarmCanvas run={null} turns={model.turns} isLive={false} t={t} />
          <Archive key={entry.key} turn={entry.turn} {...{ t, formats, locate, visible }} />
        </>
      )
        : !error && <p className="collab-empty" role="status">{loading || model.loading ? t('正在读取协作记录…', 'Loading collaboration records…')
          : scoped ? missingLabel
            : flight ? t('等待本轮执行记录。', 'Waiting for this request’s execution records.')
              : t('这个项目还没有协作记录。', 'This project has no collaboration records yet.')}</p>}
  </section>
}
