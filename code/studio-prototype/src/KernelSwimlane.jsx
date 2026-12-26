import React, { useMemo, useState } from 'react'
import {
  ArrowCounterClockwise,
  ArrowRight,
  ArrowUpRight,
  CheckCircle,
  Clock,
  Cpu,
  GitBranch,
  Lightning,
  Recycle,
  Sparkle,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react'
import {
  AGENT_LABELS,
  buildSwimlane,
  EDGE_TYPE_LABELS,
  KIND_LABELS,
  LANE_LABELS,
  SHAPE_LABELS,
  STEP_STATUS_LABELS,
  STRATEGY_LABELS,
} from './kernel-swimlane.mjs'
import './kernel-swimlane.css'

const labelOf = (table, key, t) => (Object.hasOwn(table, key) ? t(...table[key]) : key)

function formatMs(ms, t) {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return `${Math.round(ms)} ms`
  return t(`${(ms / 1000).toFixed(1)} 秒`, `${(ms / 1000).toFixed(1)} s`)
}

function StatusIcon({ status }) {
  if (status === 'completed' || status === 'healed') return <CheckCircle size={13} weight="fill" aria-hidden="true" />
  if (status === 'running') return <Clock size={13} weight="bold" aria-hidden="true" />
  if (status === 'failed' || status === 'blocked') return <XCircle size={13} weight="fill" aria-hidden="true" />
  if (status === 'waiting' || status === 'clarifying') return <WarningCircle size={13} weight="fill" aria-hidden="true" />
  return <Sparkle size={12} aria-hidden="true" />
}

export function KernelWorkflowHeader({
  model,
  t,
  selectedSeq = null,
  onSelectSeq,
  compact = false,
  onOpenWorkflow,
}) {
  const { compiledWorkflow, lane, escalatedFrom, counterexamples, synthesized, spanMs, totalTokens } = model
  const { shape, activeStrategies, strategyReasons, reusedArtifacts, replans, steps } = compiledWorkflow

  if (compact) {
    return (
      <div className="ksl-strip" role="region" aria-label={t('动态编译工作流概览', 'Compiled workflow overview')}>
        <div className="ksl-strip-lead">
          <GitBranch size={14} weight="bold" aria-hidden="true" />
          <span className="ksl-shape-pill" data-shape={shape}>{labelOf(SHAPE_LABELS, shape, t)}</span>
          {activeStrategies.map((id) => (
            <span key={id} className="ksl-strategy-pill" data-strategy={id}>
              {labelOf(STRATEGY_LABELS, id, t)}
            </span>
          ))}
          {replans.length > 0 && (
            <span className="ksl-replan-count">
              <Lightning size={11} weight="fill" aria-hidden="true" />
              {t(`${replans.length} 次中途改图`, `${replans.length} replan`)}
            </span>
          )}
        </div>
        <div className="ksl-strip-meta">
          <span>{t(`${steps.length} 个真实节点`, `${steps.length} ${steps.length === 1 ? 'node' : 'nodes'}`)}</span>
          {reusedArtifacts.length > 0 && (
            <span>{t(`复用 ${reusedArtifacts.length} 项`, `${reusedArtifacts.length} reused`)}</span>
          )}
          {onOpenWorkflow && (
            <button type="button" className="ksl-strip-jump" onClick={onOpenWorkflow}>
              {t('查看工作流', 'View workflow')}
              <ArrowRight size={11} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="ksl-header-block">
      {/* Part A: Coordinator Routing Decision Header */}
      <section className="ksl-coordinator" role="region" aria-label={t('协调者路由决策', 'Coordinator routing decision')}>
        <div className="ksl-coord-top">
          <div className="ksl-coord-identity">
            <span className="ksl-coord-icon" aria-hidden="true">
              <GitBranch size={18} weight="bold" />
            </span>
            <div className="ksl-coord-badges">
              <span className="ksl-coord-role">{t('协调者编译决策', 'Coordinator compiled decision')}</span>
              <span className="ksl-shape-pill" data-shape={shape} data-testid="workflow-shape-badge">
                {labelOf(SHAPE_LABELS, shape, t)}
              </span>
              {activeStrategies.map((id) => (
                <span key={id} className="ksl-strategy-pill" data-strategy={id} data-testid={`strategy-badge-${id}`}>
                  {labelOf(STRATEGY_LABELS, id, t)}
                </span>
              ))}
              {escalatedFrom && (
                <span className="ksl-escalation" role="status">
                  <WarningCircle size={13} aria-hidden="true" />
                  {t(
                    `由 ${labelOf(LANE_LABELS, escalatedFrom, t)} 自动升级`,
                    `Auto-escalated from ${labelOf(LANE_LABELS, escalatedFrom, t)}`,
                  )}
                </span>
              )}
              {replans.length > 0 && (
                <span className="ksl-replan-count" data-testid="workflow-replan-badge">
                  <Lightning size={12} weight="fill" aria-hidden="true" />
                  {t(`${replans.length} 次运行中改图`, `${replans.length} mid-run ${replans.length === 1 ? 'replan' : 'replans'}`)}
                </span>
              )}
              {counterexamples.length > 0 && (
                <span className="ksl-ce-count">
                  {t(
                    `${counterexamples.length} 次反例交锋`,
                    `${counterexamples.length} counterexample ${counterexamples.length === 1 ? 'round' : 'rounds'}`,
                  )}
                </span>
              )}
              {synthesized && (
                <span className="ksl-synth">{t('由历史记录推导', 'Derived from recorded tasks')}</span>
              )}
            </div>
          </div>
          <dl className="ksl-coord-metrics">
            <div>
              <dt>{t('真实节点', 'Nodes')}</dt>
              <dd>{steps.length}</dd>
            </div>
            <div>
              <dt>{t('通道', 'Lane')}</dt>
              <dd className="ksl-metric-lane">{labelOf(LANE_LABELS, lane, t).replace(/^Lane \d+ · /u, '')}</dd>
            </div>
            {spanMs > 0 && (
              <div>
                <dt>{t('耗时', 'Span')}</dt>
                <dd>{formatMs(spanMs, t)}</dd>
              </div>
            )}
            {totalTokens != null && (
              <div>
                <dt>Tokens</dt>
                <dd>{totalTokens.toLocaleString('en-US')}</dd>
              </div>
            )}
          </dl>
        </div>

        {strategyReasons.length > 0 && (
          <ul className="ksl-reason-list" data-testid="workflow-strategy-reasons">
            {strategyReasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        )}

        {reusedArtifacts.length > 0 && (
          <div className="ksl-reused-bar" data-testid="workflow-reused-artifacts">
            <span className="ksl-reused-label">
              <Recycle size={13} aria-hidden="true" />
              {t('本轮复用产物', 'Reused artifacts')}
            </span>
            <div className="ksl-reused-chips">
              {reusedArtifacts.map((artifact) => (
                <code key={artifact}>{artifact}</code>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Part B: Dynamic Compiled Step Topology (exact node count only!) */}
      <section className="ksl-topology" role="region" aria-label={t('动态编译工作流', 'Compiled dynamic workflow')} data-testid="dynamic-workflow-graph">
        <header className="ksl-pipeline-head">
          <h4>
            {t('动态编译拓扑', 'Compiled Topology')}
            <span className="ksl-order-hint">
              {t(`${steps.length} 个真实节点`, `${steps.length} real ${steps.length === 1 ? 'node' : 'nodes'}`)}
            </span>
          </h4>
          {selectedSeq != null ? (
            <button
              type="button"
              className="ksl-reset-filter"
              onClick={() => onSelectSeq?.(null)}
            >
              <ArrowCounterClockwise size={12} aria-hidden="true" />
              {t('清除聚焦', 'Clear focus')}
            </button>
          ) : (
            <span className="ksl-pipeline-tip">
              {t('点击节点可聚焦下方时序与黑板记录', 'Click any node to focus its timeline & blackboard entry')}
            </span>
          )}
        </header>

        {steps.length === 0 ? (
          <p className="ksl-topo-empty">{t('当前时间点尚无已执行节点。', 'No executed nodes at this point.')}</p>
        ) : (
          <ol className="ksl-flow" data-count={steps.length}>
            {steps.map((step, idx) => {
              const isSelected = selectedSeq === step.seq
              const isReplan = step.replanInserted === true
              const statusKey = Object.hasOwn(STEP_STATUS_LABELS, step.status) ? step.status : 'completed'
              return (
                <li className="ksl-flow-item" key={step.id}>
                  {idx > 0 && (
                    <div className="ksl-edge" data-edge={step.edgeType} aria-hidden="true">
                      <span className="ksl-edge-line" />
                      <span className="ksl-edge-badge">{labelOf(EDGE_TYPE_LABELS, step.edgeType, t)}</span>
                      <ArrowRight size={13} weight="bold" className="ksl-edge-arrow" />
                    </div>
                  )}
                  <button
                    type="button"
                    className="ksl-node-card"
                    data-step-seq={step.seq}
                    data-status={statusKey}
                    data-replan={isReplan || undefined}
                    data-edge={step.edgeType}
                    aria-pressed={isSelected}
                    onClick={() => onSelectSeq?.(isSelected ? null : step.seq)}
                  >
                    <div className="ksl-node-top">
                      <span className="ksl-node-seq">#{step.stepOrder}</span>
                      <span className="ksl-node-status" data-status={statusKey}>
                        <StatusIcon status={statusKey} />
                        {labelOf(STEP_STATUS_LABELS, statusKey, t)}
                      </span>
                    </div>

                    {isReplan && (
                      <span className="ksl-replan-tag" data-testid={`replan-tag-${step.seq}`}>
                        <Lightning size={11} weight="fill" aria-hidden="true" />
                        {t('运行中动态插入', 'Inserted mid-run')}
                      </span>
                    )}

                    <strong className="ksl-node-title">{step.label}</strong>
                    <div className="ksl-node-agent">
                      <Cpu size={11} aria-hidden="true" />
                      <span>{labelOf(AGENT_LABELS, step.agent, t)}</span>
                    </div>
                    {step.summary && <p className="ksl-node-summary">{step.summary}</p>}
                    {(step.durationMs != null || step.tokens != null) && (
                      <div className="ksl-node-foot">
                        {step.durationMs != null && <span>{formatMs(step.durationMs, t)}</span>}
                        {step.tokens != null && <span>{step.tokens.toLocaleString('en-US')} tok</span>}
                      </div>
                    )}
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </section>
    </div>
  )
}

export const KernelSdlcHeader = KernelWorkflowHeader

export function KernelSwimlane({
  run,
  time = null,
  t,
  onSelectNode,
  onInspectNode,
  selectedSeq: controlledSeq,
  onSelectSeq: controlledOnSelectSeq,
  showHeader = true,
  model: providedModel,
}) {
  const [localSeq, setLocalSeq] = useState(null)
  const selectedSeq = controlledSeq !== undefined ? controlledSeq : localSeq
  const setSelectedSeq = controlledOnSelectSeq ?? setLocalSeq

  const computedModel = useMemo(() => (providedModel ?? buildSwimlane(run, time, t)), [providedModel, run, time, t])
  const selected = computedModel.entries.find((e) => e.seq === selectedSeq)
    ?? computedModel.counterexamples[0]
    ?? computedModel.entries.at(-1)

  const handleSelectSeq = (seq) => {
    setSelectedSeq(seq)
    if (seq != null) {
      const target = computedModel.entries.find((e) => e.seq === seq)
      if (target?.nodeId && onSelectNode) onSelectNode(target.nodeId)
    }
  }

  return (
    <div className="ksl-wrap">
      {showHeader && (
        <KernelWorkflowHeader
          model={computedModel}
          t={t}
          selectedSeq={selectedSeq}
          onSelectSeq={handleSelectSeq}
        />
      )}

      {/* Part C: Ordered Execution Timeline & Multi-Agent Stream */}
      {computedModel.rows.length > 0 ? (
        <>
          <section className="ksl-timeline-section" aria-label={t('有序执行时序与多智能体交锋', 'Ordered execution timeline & collaboration')}>
            <header className="ksl-section-head">
              <h4>
                {t('有序执行时序', 'Ordered Execution Timeline')}
                <span className="ksl-order-hint">
                  {t(`步骤 1 → ${computedModel.entries.length}`, `Steps 1 → ${computedModel.entries.length}`)}
                </span>
              </h4>
              {selectedSeq != null && (
                <button
                  type="button"
                  className="ksl-filter-chip"
                  onClick={() => setSelectedSeq(null)}
                >
                  <span>{t(`聚焦步骤 #${selectedSeq}`, `Focused #${selectedSeq}`)}</span>
                  <span aria-hidden="true">×</span>
                </button>
              )}
            </header>

            <div className="ksl-grid" role="region" aria-label={t('多智能体时间轴泳道', 'Multi-agent timeline swimlane')}>
              {computedModel.rows.map(({ agent, bars }) => {
                const isCoordinator = agent === 'coordinator'
                return (
                  <div className="ksl-row" key={agent} data-coordinator={isCoordinator || undefined}>
                    <div className="ksl-agent" title={labelOf(AGENT_LABELS, agent, t)}>
                      {isCoordinator && <GitBranch size={12} weight="bold" className="ksl-agent-icon" aria-hidden="true" />}
                      <span>{labelOf(AGENT_LABELS, agent, t)}</span>
                    </div>
                    <div className="ksl-track">
                      {bars.map((bar) => {
                        const isSelected = selected?.seq === bar.seq
                        const isCE = bar.kind === 'counterexample' || !!bar.mismatch
                        const isReplan = bar.replanInserted === true || bar.kind === 'escalation' || !!bar.escalatedFrom
                        const isDimmed = selectedSeq != null && bar.seq !== selectedSeq
                        const caption = `${labelOf(KIND_LABELS, bar.kind, t)}${bar.summary ? ` · ${bar.summary}` : ''}`
                        return (
                          <button
                            key={bar.seq}
                            type="button"
                            className="ksl-bar"
                            data-status={bar.status}
                            data-kind={bar.kind}
                            data-counterexample={isCE || undefined}
                            data-escalation={isReplan || undefined}
                            data-replan={bar.replanInserted || undefined}
                            data-dimmed={isDimmed || undefined}
                            aria-pressed={isSelected}
                            title={`${t(`步骤 ${bar.seq}`, `Step ${bar.seq}`)} · ${caption}`}
                            style={{ left: `${bar.leftPct}%`, width: `${bar.widthPct}%` }}
                            onClick={() => handleSelectSeq(selectedSeq === bar.seq ? null : bar.seq)}
                          >
                            <span className="ksl-bar-seq">#{bar.seq}</span>
                            <span className="ksl-bar-text">{labelOf(KIND_LABELS, bar.kind, t)}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <section className="ksl-stream" aria-label={t('黑板事件与反例流', 'Blackboard event & counterexample stream')}>
            <header className="ksl-stream-head">
              <h4>{t('黑板协作记录（步骤 1 → N）', 'Collaboration stream (Steps 1 → N)')}</h4>
              <span>{t(`${computedModel.entries.length} 条记录`, `${computedModel.entries.length} entries`)}</span>
            </header>

            <ol className="ksl-cards">
              {computedModel.entries.map((entry) => {
                const isSelected = selected?.seq === entry.seq
                const isDimmed = selectedSeq != null && entry.seq !== selectedSeq
                const step = computedModel.compiledWorkflow.steps.find((s) => s.seq === entry.seq)
                const isReplan = step?.replanInserted || entry.replanInserted
                return (
                  <li
                    key={entry.seq}
                    className="ksl-card"
                    data-selected={isSelected || undefined}
                    data-dimmed={isDimmed || undefined}
                    data-kind={entry.kind}
                    data-replan={isReplan || undefined}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    onClick={() => handleSelectSeq(entry.seq)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        handleSelectSeq(entry.seq)
                      }
                    }}
                  >
                    <div className="ksl-card-top">
                      <span className="ksl-step-badge">{t(`步骤 ${entry.seq}`, `Step ${entry.seq}`)}</span>
                      <strong>{labelOf(AGENT_LABELS, entry.agent, t)}</strong>
                      <span className="ksl-kind">{labelOf(KIND_LABELS, entry.kind, t)}</span>
                      {isReplan && (
                        <span className="ksl-replan-tag inline">
                          <Lightning size={10} weight="fill" aria-hidden="true" />
                          {t('运行中动态插入', 'Inserted mid-run')}
                        </span>
                      )}
                      {step?.edgeType && entry.seq > 1 && (
                        <span className="ksl-edge-chip" data-edge={step.edgeType}>
                          {labelOf(EDGE_TYPE_LABELS, step.edgeType, t)}
                        </span>
                      )}
                      {entry.durationMs != null && <small>{formatMs(entry.durationMs, t)}</small>}
                      {entry.tokens != null && <small>{entry.tokens.toLocaleString('en-US')} tokens</small>}
                    </div>
                    {entry.summary && <p className="ksl-summary">{entry.summary}</p>}
                    {entry.mismatch && (
                      <div className="ksl-mismatch">
                        <span><b>{t('预期', 'Expected')}</b> {entry.mismatch.expected || '—'}</span>
                        <span><b>{t('实测', 'Actual')}</b> {entry.mismatch.actual || '—'}</span>
                        {entry.mismatch.ruleRef && <code>{entry.mismatch.ruleRef}</code>}
                      </div>
                    )}
                    {entry.refs?.length > 0 && (
                      <div className="ksl-refs">
                        {t('引用', 'Refs')}: {entry.refs.map((ref) => <code key={ref}>{String(ref)}</code>)}
                      </div>
                    )}
                    {entry.nodeId && (onInspectNode || onSelectNode) && (
                      <button
                        type="button"
                        className="ksl-node-jump"
                        onClick={(e) => { e.stopPropagation(); (onInspectNode ?? onSelectNode)(entry.nodeId) }}
                      >
                        {t('查看节点详情', 'Inspect task')}<ArrowUpRight size={12} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                )
              })}
            </ol>
          </section>
        </>
      ) : (
        <p className="collab-empty">{t('此处还没有智能体泳道记录。', 'No agent swimlane records at this point.')}</p>
      )}
    </div>
  )
}
