import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowClockwise, ArrowUpRight, CaretLeft, CaretRight, ClockCounterClockwise,
  Cpu, GearSix, Kanban, LinkSimple, Pause, Play, Pulse, UsersThree, Wrench,
} from '@phosphor-icons/react'
import {
  activeRun, collaborationEdges, collaborationHistory, collaborationLayout, collaborationRequestId, collaborationStage,
  eventKind, findCollaborationEntry, overlappingTasks, recordedCallAttempts, recordedDecision, recordedNodes, recordedRetryCount, replayTimes,
  resolveCollaborationRequestIds, timeOf,
} from './kernel-collaboration.mjs'
import { useCollaboration } from './useCollaboration.js'
import { deliveryTaskReason, executionFacts, observedDeliveryTasks } from './kernel-developer-evidence.mjs'
import { KernelDeliveryEvidence } from './KernelDeliveryEvidence.jsx'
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
const eventNames = {
  start: ['开始执行', 'Started'],
  end: ['结束执行', 'Finished'],
  pending: ['登记任务', 'Task registered'],
  superseded: ['结果已替代', 'Result superseded'],
  'run-start': ['本轮开始', 'Run started'],
  'run-end': ['本轮结束', 'Run finished'],
  decision: ['执行安排', 'Execution decision'],
  'task/dispatch': ['任务已派发', 'Task dispatched'],
  'task/wait': ['任务等待', 'Task waiting'],
  'task/end': ['任务结束', 'Task finished'],
  'task/blocked': ['任务受阻', 'Task blocked'],
  'acceptance/start': ['自动检查开始', 'Automated check started'],
  'acceptance/end': ['自动检查结束', 'Automated check finished'],
  'acceptance/invalidated': ['检查结果失效', 'Check result invalidated'],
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

function Status({ value, t, model = false }) {
  const known = Object.hasOwn(statuses, value)
  return <span className="collab-status" data-status={known ? value : undefined}>
    <span aria-hidden="true" />{model && value === 'completed' ? t('已返回', 'Returned') : known ? t(...statuses[value]) : t('未记录', 'Unrecorded')}
  </span>
}

function NodeButton({ node, selected, onSelect, t, graph, style, overlaps, attempt }) {
  const { Icon = GearSix, name, short } = executors[node.executor] ?? {}
  const label = stage(node, t)
  return <button type="button" className="collab-node" style={style} title={label}
    data-graph-node={graph ? node.id : undefined}
    data-status={node.status} aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>
    <Icon size={17} aria-hidden="true" className="collab-node-icon" />
    <span className="collab-node-text">
      <strong>{label}</strong>
      <span className="collab-node-meta">
        {attempt?.ordinal ? <span>{t(`调用 ${attempt.ordinal}`, `Call ${attempt.ordinal}`)}</span> : name && <span>{t(...(short ?? name))}</span>}
        <Status value={node.status} t={t} model={node.executor === 'model'} />
        {overlaps && <span className="collab-overlap" role="img" title={t('执行时间有重叠', 'Execution overlaps another task')}
          aria-label={t('执行时间有重叠', 'Execution overlaps another task')} />}
      </span>
    </span>
  </button>
}

function Graph({ nodes, edges, selected, onSelect, t, overlap, attempts }) {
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
          <NodeButton key={id} node={byId.get(id)} graph overlaps={overlap.has(id)} attempt={attempts.get(id)} {...{ selected, onSelect, t }}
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

function Activity({ events, nodes, selected, onSelect, t, formats, legacyIds, attempts }) {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]))
  const taskMap = new Map(nodes.filter((node) => node.taskId).map((node) => [node.taskId, node]))
  if (!events.length) return <p className="collab-empty">{t('此处还没有事件。', 'No events at this point.')}</p>
  return <ol className="collab-events">
    {events.map((event, index) => {
      const node = nodeMap.get(event.nodeId) ?? taskMap.get(event.taskId)
      const kind = event.status === 'superseded' ? 'superseded' : eventKind(event.type)
      const isRegistration = node && legacyIds.has(node.id) && ['start', 'end'].includes(kind)
      const label = isRegistration
        ? kind === 'start' ? t('结果开始登记', 'Result registration started') : t('结果登记完成', 'Result registration finished')
        : kind === 'end' && node?.executor === 'model' && event.status === 'completed' ? t('模型调用返回', 'Model call returned')
        : named(eventNames, kind, t)
      const message = kind === 'decision' ? decisionMessage(event, t)
        : kind === 'end' && node?.executor === 'model' && event.status === 'completed' ? t('已返回', 'Returned')
        : kind === 'end' ? named(statuses, event.status ?? event.message, t) : event.message
      return <li key={index}>
        <div>{isRegistration && <small>{t('登记时间', 'Registered')} </small>}<RecordedTime value={event.at} formats={formats} /></div>
        <div>
          <div className="collab-event-title">
            <strong>{label}</strong>
            {kind === 'decision' && Object.hasOwn(planSources, event.source) &&
              <span className="collab-event-source">{named(planSources, event.source, t)}</span>}
            {node ? <button type="button" aria-pressed={selected === node.id} onClick={() => onSelect(node.id)}>
              {stage(node, t)}{attempts.get(node.id)?.ordinal ? t(` · 调用 ${attempts.get(node.id).ordinal}`, ` · call ${attempts.get(node.id).ordinal}`) : ''}
            </button> : event.nodeId && <code>{event.nodeId}</code>}
          </div>
          {message && <p>{message}</p>}
          {event.code && <code>{event.code}</code>}
          {event.reason?.code && <code>{event.reason.code}</code>}
          {!!event.reason?.dependencies?.length && <p>{t('等待前置任务', 'Waiting for dependencies')} · {event.reason.dependencies.join(', ')}</p>}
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

function NodeInspector({ node, nodes, events, onSelect, t, formats, overlap, showEvents, time, visible, resultOnly, ledger, run, attempt }) {
  if (!node) return null
  const taskEvents = events.filter((event) => event.nodeId === node.id || (node.taskId && event.taskId === node.taskId))
  const reason = deliveryTaskReason(time === null ? run : { events: [...events].reverse() }, node)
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
  const recordedDuration = resultOnly && time === null
    ? ledger.findLast((item) => !item.synthesized && item.nodeId === node.id && Number.isFinite(item.durationMs) && item.durationMs >= 0)?.durationMs
    : undefined
  const facts = [
    [t('执行者', 'Executor'), executors[node.executor] && t(...executors[node.executor].name)],
    !resultOnly && [t('触发记录', 'Start record'), start?.message || (Number.isFinite(started) && <RecordedTime value={startTime} formats={formats} />)],
    resultOnly ? [t('记录的耗时', 'Recorded duration'), Number.isFinite(recordedDuration) && durationLabel(recordedDuration, t, formats)]
      : inProgress && Number.isFinite(started) ? [t('已用时', 'Elapsed'), <ElapsedTime {...{ started, time, visible, t, formats }} />]
        : [t('耗时', 'Duration'), Number.isFinite(elapsed) && elapsed >= 0 && durationLabel(elapsed, t, formats)],
    [t('用量', 'Usage'), model && tokens],
    [t('模型', 'Model'), model && node.model],
    [t('推理档位', 'Effort'), model && named({ low: ['低', 'Low'], high: ['高', 'High'] }, node.effort, t)],
    !resultOnly && [node.status === 'blocked' && !node.startedAt ? t('受阻记录', 'Blocked at') : t('结束时间', 'Finished at'),
      Number.isFinite(finished) && <RecordedTime value={node.finishedAt} formats={formats} />],
  ].filter((fact) => fact && fact[1])
  function related(id) {
    return known.has(id) ? <button type="button" onClick={() => onSelect(id)}>{stage(known.get(id), t)}<ArrowUpRight size={12} aria-hidden="true" /></button>
      : <code>{id}</code>
  }
  return <aside className="collab-inspector" aria-label={t('节点详情', 'Task details')}>
    <header>
      <h3>{stage(node, t)}</h3>
      <Status value={node.status} t={t} model={model} />
    </header>
    <dl className="collab-facts">
      {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {attempt?.ordinal && <p className="collab-evidence-note">{t(`同名调用 ${attempt.ordinal}`, `Same-stage call ${attempt.ordinal}`)} · {attempt.retry === null
      ? t('未记录是否为重试', 'Whether it was a retry was not recorded')
      : attempt.retry === 0 ? t('记录为首次尝试', 'Recorded as the initial attempt') : t(`记录为第 ${attempt.retry} 次重试`, `Recorded as retry ${attempt.retry}`)}</p>}
    {resultOnly && <p className="collab-evidence-note">{t('任务结果在 Harness 返回后登记；登记时刻不能代表实际起止时间。', 'Task results were registered after the Harness returned; registration times are not execution start or finish times.')}</p>}
    <dl className="collab-evidence">
      {artifact && <div><dt>{t('记录的产物', 'Recorded artifact')}</dt><dd>{artifact}</dd></div>}
      {dependencies.length > 0 && <div><dt>{t('前置', 'Depends on')}</dt><dd>
        {[...new Set(dependencies)].map((id) => <React.Fragment key={id}>{related(id)}</React.Fragment>)}
      </dd></div>}
      {node.parentId && <div><dt>{t('父调用', 'Parent task')}</dt><dd>{related(node.parentId)}</dd></div>}
      {overlap.has(node.id) && <div><dt>{t('同时执行', 'Overlapped')}</dt><dd>
        {overlap.get(node.id).map((id) => <React.Fragment key={id}>{related(id)}</React.Fragment>)}
      </dd></div>}
      {node.code && <div><dt>{t('诊断', 'Diagnostic')}</dt><dd><code>{node.code}</code></dd></div>}
      {reason?.code && reason.code !== node.code && <div><dt>{t('原因', 'Reason')}</dt><dd><code>{reason.code}</code></dd></div>}
      {!!reason?.dependencies?.length && <div><dt>{t('等待任务', 'Waiting for')}</dt><dd>{reason.dependencies.join(' · ')}</dd></div>}
      {reason?.taskId && <div><dt>{t('相关任务', 'Related task')}</dt><dd>{reason.taskId}</dd></div>}
      {!!reason?.gates?.length && <div><dt>{t('等待检查', 'Waiting for gates')}</dt><dd>{reason.gates.join(' · ')}</dd></div>}
      {!!reason?.outputs?.length && <div><dt>{t('相关产物', 'Related outputs')}</dt><dd>{reason.outputs.join(' · ')}</dd></div>}
      {Number.isSafeInteger(reason?.criteriaCount) && <div><dt>{t('相关条件', 'Related criteria')}</dt><dd>{reason.criteriaCount}</dd></div>}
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

function RunDetails({ decision, t, canLocate, locate, configure, knowledge }) {
  const items = [
    [t('执行方式', 'Route'), named(routes, decision?.route, t)],
    [t('当轮处理方式', 'Turn approach'), named(methods, decision?.method, t)],
    [t('依据', 'Reason'), named(reasons, decision?.reason, t) ||
      (!decision?.route && !decision?.method && decision && decisionMessage(decision, t))],
    [t('目标', 'Targets'), (decision?.targets ?? []).map((value) => named(scopes, value, t)).join(' · ')],
    [t('保留项', 'Preserve'), (decision?.preserve ?? []).map((value) => named(scopes, value, t)).join(' · ')],
  ].filter(([, value]) => value)
  return <details className="collab-run-details">
    <summary>{t('本轮安排与依据', 'Recorded decisions')}</summary>
    {!!items.length && <dl>{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {!items.length && <p>{t('本轮未记录安排依据。', 'No decision basis was recorded for this run.')}</p>}
    {canLocate && <button type="button" onClick={locate}>{t('查看同轮原话', 'Open original request')}<ArrowUpRight size={13} aria-hidden="true" /></button>}
    {canLocate && <button type="button" onClick={knowledge}>{t('查看同轮知识', 'Open request knowledge')}<ArrowUpRight size={13} aria-hidden="true" /></button>}
    <button type="button" onClick={configure}>{t('维护系统策略', 'Manage system policy')}<ArrowUpRight size={13} aria-hidden="true" /></button>
  </details>
}

function RecordedStrategies({ run, t }) {
  const ledger = Array.isArray(run.ledger) && run.ledger.length ? run.ledger
    : Array.isArray(run.blackboard) && run.blackboard.length ? run.blackboard : []
  const decisions = ledger.filter((item) => !item.synthesized && item.strategyDecision)
  const records = decisions.length ? decisions.map((item) => item.strategyDecision)
    : run.strategyDecision ? [run.strategyDecision] : []
  if (!records.length) return null
  return <details className="collab-run-details">
    <summary>{t('记录的策略选择', 'Recorded strategy choices')}</summary>
    <p>{t('以下是记录中的选择，不能单独证明策略已执行。', 'These recorded choices alone do not prove that a strategy ran.')}</p>
    {records.map((record, index) => <div key={index} className="collab-strategy-record">
      {record.source && <span>{t('来源：', 'Source: ')}{named({ model: ['模型', 'Model'], kernel: ['Kernel', 'Kernel'], heuristic: ['启发式', 'Heuristic'] }, record.source, t)}</span>}
      {record.shape && <code>{record.shape}</code>}
      {(record.activeStrategies ?? []).map((strategy) => <code key={strategy}>{strategy}</code>)}
      {(record.reasons ?? []).map((reason, i) => <p key={i}>{reason}</p>)}
    </div>)}
  </details>
}

function RecordedDeliveryPlan({ run, t }) {
  const ledger = Array.isArray(run.ledger) ? run.ledger : []
  const plans = run.kind === 'delivery' ? ledger.filter((item) => !item.synthesized &&
    item.kind === 'workflow-wave' && typeof item.summary === 'string' && /^Module B\b/u.test(item.summary)) : []
  if (!plans.length) return null
  return <details className="collab-run-details">
    <summary>{t('记录的交付计划', 'Recorded delivery plan')}</summary>
    <p>{t('这是计划编制记录；实际任务及其结果请核对下方事件。', 'This records plan compilation; check the events below for actual tasks and results.')}</p>
    {plans.map((item, index) => <p key={index}>{item.summary}</p>)}
  </details>
}

function RunWorkspace({ run, turnWork, t, formats, canLocate, locate, configure, knowledge, visible }) {
  const [selected, onSelect] = useState(null)
  const [time, setTime] = useState(null)
  const [eventFilter, setEventFilter] = useState(null)
  const [activityOpen, setActivityOpen] = useState(true)
  const [allEvents, times] = useMemo(() => [
    [...run.events].reverse().sort((a, b) => (timeOf(b.at) || 0) - (timeOf(a.at) || 0)),
    replayTimes(run.events),
  ], [run.events])
  const nodes = useMemo(() => recordedNodes(run, time), [run, time])
  const ledger = Array.isArray(run.ledger) ? run.ledger : []
  const observedTasks = useMemo(() => observedDeliveryTasks(run), [run])
  const observedBlocks = useMemo(() => new Set(run.events.filter((event) => event.type === 'task/blocked' && event.taskId).map((event) => event.taskId)), [run.events])
  const legacyIds = useMemo(() => new Set(run.kind === 'delivery' ? nodes.filter((item) => item.stage === 'module-c-task' &&
    !observedTasks.has(item.taskId) && !observedBlocks.has(item.taskId)).map((item) => item.id) : []), [run.kind, nodes, observedTasks, observedBlocks])
  const facts = useMemo(() => executionFacts({ nodes, events: time === null ? run.events :
    run.events.filter((event) => timeOf(event.at) <= time) }), [run, nodes, time])
  const decisions = facts.decisions.filter((item, index, all) => index === 0 ||
    ['route', 'method', 'reason'].some((key) => item[key] !== all[index - 1][key]))
  const endEvent = [...run.events].reverse().find((event) => event.type === 'run-end')
  const failedRun = ['failed', 'blocked'].includes(run.status)
  const edges = useMemo(() => collaborationEdges(nodes), [nodes])
  const events = time === null ? allEvents : allEvents.filter((event) => timeOf(event.at) <= time)
  const overlap = useMemo(() => overlappingTasks(nodes.filter((item) => !legacyIds.has(item.id)),
    time ?? times.at(-1)), [nodes, time, times, legacyIds])
  const attempts = useMemo(() => recordedCallAttempts(nodes), [nodes])
  const returnedCalls = nodes.filter((item) => item.executor === 'model' && item.status === 'completed').length
  const retries = time === null ? recordedRetryCount(nodes, turnWork) : recordedRetryCount(nodes)
  const unknownRetries = retries === null && [...attempts.values()].some((item) => item.repeated && item.retry === null)
  const decision = recordedDecision(run, time)
  const node = nodes.find((item) => item.id === selected) ??
    nodes.find((item) => ['failed', 'blocked'].includes(item.status)) ?? nodes.find((item) => item.status === 'running') ?? nodes[0]
  const selectedId = node?.id
  const shared = { nodes, selected: selectedId, onSelect, t }
  return <>
    <div className="collab-run">
      <div className="collab-run-meta">
        <strong>{runName(run, t)}</strong>
        {time === null && <Status value={run.status} t={t} />}
        {run.mode && <span>{named(modes, run.mode, t)}</span>}
        {decision?.route && <span>{named(routes, decision.route, t)}</span>}
        {Object.hasOwn(planSources, decision?.source) && <span className="collab-plan-source">{named(planSources, decision.source, t)}</span>}
        {time !== null && <span>{t('历史回放', 'Replay')}</span>}
      </div>
      <div className="collab-run-links">
        {canLocate && <button type="button" onClick={locate}>{t('查看同轮原话', 'Open original request')} ↗</button>}
        {canLocate && <button type="button" onClick={knowledge}>{t('本轮知识', 'Request knowledge')} ↗</button>}
      </div>
      <RunDetails {...{ decision, t, locate, configure, knowledge }} canLocate={time === null && canLocate} />
      {time === null && <RecordedStrategies run={run} t={t} />}
      {time === null && <RecordedDeliveryPlan run={run} t={t} />}
    </div>
    {time === null && failedRun && <div className="collab-failure" role="status">
      <strong>{run.status === 'blocked' ? t('本轮受阻', 'This run was blocked') : t('本轮未完成', 'This run did not complete')}</strong>
      <span>{endEvent?.code === 'CONTRACT_INVALID'
        ? t('契约候选未通过校验', 'The contract candidate did not pass validation')
        : endEvent?.code ? t('结束时记录了诊断', 'A diagnostic was recorded at the end') : t('具体原因未记录', 'No specific cause was recorded')}
        {endEvent?.code && <> · <code>{endEvent.code}</code></>}</span>
      {run.kind === 'turn' && !canLocate && <small>{t('同轮对话未归档，可查看本页任务和事件。', 'The corresponding conversation was not archived; task and event records remain below.')}</small>}
    </div>}
    <div className="collab-summary">
      <span>{returnedCalls ? t(`${returnedCalls} 次模型调用已返回`, `${returnedCalls} model calls returned`)
        : facts.calls ? t(`记录 ${facts.calls} 次模型调用`, `${facts.calls} recorded model calls`) : t('模型调用未记录', 'No model calls recorded')}</span>
      {retries !== null ? <span>{t(`其中 ${retries} 次重试`, `Including ${retries} retries`)}</span>
        : unknownRetries && <span>{t('执行记录未关联重试次数', 'Retry count not linked in this execution record')}</span>}
      <span>{facts.tokens === null ? t('用量未记录', 'Usage unrecorded') : `${t('节点用量合计', 'Recorded node usage')} ${formats.number.format(facts.tokens)} tokens${facts.unreportedCalls ? t(' · 部分用量未记录', ' · partial usage') : ''}`}</span>
      {decisions.length > 1 && <span>{t(`${decisions.length - 1} 次安排变更`, `${decisions.length - 1} decision changes`)}</span>}
      {!!facts.exceptions.length && <span className="collab-summary-warning">{t(`${facts.exceptions.length} 项失败或受阻`, `${facts.exceptions.length} failed or blocked`)}</span>}
    </div>
    {decisions.length > 1 && <details className="collab-replans"><summary>{t('查看安排如何改变', 'See decision changes')}</summary>
      <ol>{decisions.map((item, index) => <li key={index}>{decisionMessage(item, t) || t('未记录说明', 'No explanation recorded')}</li>)}</ol>
    </details>}
    {time === null && <KernelDeliveryEvidence evidence={run.deliveryEvidence} t={t} />}
    <div className="collab-layout" data-has-inspector={Boolean(node)}>
      <div className="collab-primary">
            {!nodes.length ? <p className="collab-empty">{t('此处还没有任务节点。', 'No tasks at this point.')}</p>
              : <Graph {...shared} {...{ edges, overlap, attempts }} />}
              <div className="collab-disclosures">
                {!!nodes.length && <details className="collab-disclosure">
                  <summary><Kanban size={14} aria-hidden="true" />{t('任务看板', 'Task board')}</summary>
                  <Board {...shared} />
                </details>}
                {!!nodes.length && <details className="collab-disclosure">
                  <summary><UsersThree size={14} aria-hidden="true" />{t('执行类型', 'Executor types')}</summary>
                  <Members {...shared} />
                </details>}
                <details
                  className="collab-disclosure"
                  open={activityOpen || Boolean(eventFilter) || undefined}
                  onToggle={(e) => setActivityOpen(e.currentTarget.open)}
                >
                  <summary><Pulse size={14} aria-hidden="true" />{t('事件动态', 'Activity timeline')}</summary>
                  {eventFilter && <button className="collab-event-link" type="button" onClick={() => setEventFilter(null)}>
                    {t('查看全部动态', 'Show all activity')}
                  </button>}
                  <Activity {...shared} events={eventFilter ? events.filter((event) => event.nodeId === eventFilter || (node?.taskId && event.taskId === node.taskId)) : events} {...{ formats, legacyIds, attempts }} />
                </details>
              </div>
        <Playback {...{ times, time, setTime, t, formats, visible }} />
        <details className="collab-evidence-details"><summary>{t('记录范围', 'About this record')}</summary>
          <p>{t('连线表示记录的依赖或调用，不代表消息交接或独立验收。', 'Links show recorded dependencies or calls, not messages or independent acceptance.')}</p>
          {legacyIds.size > 0 && <p>{t('部分交付任务只记录了结果登记时间，不能据此判断实际并行。', 'Some delivery tasks record result registration only; those times cannot establish concurrency.')}</p>}
        </details>
      </div>
        <NodeInspector {...{ node, nodes, events, onSelect, t, formats, overlap, time, visible, ledger, run }} attempt={attempts.get(node?.id)} resultOnly={legacyIds.has(node?.id)}
          showEvents={(id) => { setEventFilter(id); setActivityOpen(true) }} />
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

export function KernelCollaboration({ model, t, projectId, initialRunId, focus, navigate, visible, flight, revision, exporting, notify, onRoundChange }) {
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
  const roundStatus = entry?.run?.status
  const baseRevision = entry?.run?.baseRevision
  const baseHash = entry?.run?.baseHash
  const canLocate = !!requestId && model.turns.some((turn) => turn.requestId === requestId)
  useEffect(() => {
    if (visible && !loading) onRoundChange?.(entry?.run?.kind === 'delivery' ? null : requestId || null,
      { roundStatus, baseRevision, baseHash })
  }, [visible, loading, entry?.key, requestId, roundStatus, baseRevision, baseHash, onRoundChange])
  const locate = () => navigate('understanding', {
    requestId, kind: undefined, id: undefined, file: undefined, path: undefined,
  })
  const knowledge = () => navigate('knowledge', { requestId, kind: undefined, id: undefined, file: undefined, path: undefined })
  const configure = () => navigate('policy')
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
      <h2>{t('执行记录', 'Execution records')}</h2>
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
    {entry?.run ? <RunWorkspace key={entry.key} run={entry.run} turnWork={entry.run.kind === 'turn'
      ? model.turns.find((turn) => turn.requestId === entry.run.requestId)?.result?.trialWork : null}
      {...{ t, formats, canLocate, locate, configure, knowledge, visible }} />
      : entry?.turn ? (
        <Archive key={entry.key} turn={entry.turn} {...{ t, formats, locate, visible }} />
      )
        : !error && <p className="collab-empty" role="status">{loading || model.loading ? t('正在读取协作记录…', 'Loading collaboration records…')
          : scoped ? missingLabel
            : flight ? t('等待本轮执行记录。', 'Waiting for this request’s execution records.')
              : t('这个项目还没有协作记录。', 'This project has no collaboration records yet.')}</p>}
  </section>
}
