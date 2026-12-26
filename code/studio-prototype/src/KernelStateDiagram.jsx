import React, { useId, useState } from 'react'
import { ArrowRight, X } from '@phosphor-icons/react'
import './kernel-visual-rules.css'

const DIFF_LABELS = {
  added: ['新增', 'Added'],
  changed: ['变更', 'Changed'],
  removed: ['移除', 'Removed'],
}

function keyActivate(handler) {
  return (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handler()
    }
  }
}

function layoutMachine(machine) {
  const states = machine.states ?? []
  const transitions = machine.transitions ?? []
  const nodeW = 136, nodeH = 48, gapX = 140, padX = 28
  const positions = new Map()
  states.forEach((st, i) => {
    positions.set(st.id, { x: padX + i * (nodeW + gapX), y: 0, w: nodeW, h: nodeH, index: i })
  })
  const stateTransitions = transitions.filter((tr) => tr.from !== '__start__' && positions.has(tr.from) && positions.has(tr.to))
  let maxAbove = 36
  let maxBelow = 36
  const arcMeta = stateTransitions.map((tr, idx) => {
    const from = positions.get(tr.from), to = positions.get(tr.to)
    const forward = to.index > from.index
    const span = Math.abs(to.index - from.index)
    const arcOffset = forward ? (span > 1 ? -46 - idx * 14 : 0) : 48 + idx * 18
    if (arcOffset < 0) maxAbove = Math.max(maxAbove, Math.abs(arcOffset) + 28)
    if (arcOffset > 0) maxBelow = Math.max(maxBelow, arcOffset + 32)
    return { tr, from, to, forward, arcOffset }
  })
  const topY = Math.max(58, maxAbove + 18)
  states.forEach((st) => {
    const p = positions.get(st.id)
    p.y = topY
  })
  const width = Math.max(460, padX * 2 + Math.max(1, states.length) * nodeW + Math.max(0, states.length - 1) * gapX)
  const height = Math.max(166, topY + nodeH + maxBelow)
  return { positions, width, height, arcMeta }
}

function StateMachineCanvas({ machine, onRule, t }) {
  const arrowId = useId()
  const [selected, setSelected] = useState(null)
  const { positions, width, height, arcMeta } = layoutMachine(machine)
  const transitions = machine.transitions ?? []
  const initTransitions = transitions.filter((tr) => tr.from === '__start__')

  return (
    <div className="ksd-card">
      <div className="ksd-card-head">
        <strong>{machine.label}</strong>
        <span>{machine.fieldLabel || machine.field}</span>
        <code>{machine.entity}.{machine.field}</code>
      </div>
      <div className="ksd-scroll" tabIndex={0} role="region" aria-label={t(`${machine.label} 状态机`, `${machine.label} state machine`)}>
        <svg className="ksd-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
          <defs>
            <marker id={arrowId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M 1 1 L 7 4 L 1 7" fill="none" stroke="context-stroke" strokeWidth="1.4" />
            </marker>
          </defs>
          {initTransitions.map((tr) => {
            const target = positions.get(tr.to)
            if (!target) return null
            const cx = target.x + target.w / 2
            const isSel = selected?.kind === 'transition' && selected.item.id === tr.id
            const toggle = () => setSelected(isSel ? null : { kind: 'transition', item: tr })
            return (
              <g
                key={tr.id}
                className="ksd-edge"
                data-diff={tr.diff !== 'same' ? tr.diff : undefined}
                data-selected={isSel || undefined}
                role="button"
                tabIndex={0}
                aria-label={`${tr.label} → ${tr.to}`}
                aria-pressed={isSel}
                onClick={toggle}
                onKeyDown={keyActivate(toggle)}
              >
                <circle cx={cx} cy={14} r={4} className="ksd-start-dot" />
                <path d={`M ${cx} 18 L ${cx} ${target.y - 3}`} fill="none" markerEnd={`url(#${arrowId})`} />
                <text x={cx + 8} y={Math.max(32, target.y - 16)} className="ksd-edge-label">{tr.label}</text>
              </g>
            )
          })}
          {arcMeta.map(({ tr, from, to, forward, arcOffset }) => {
            const x1 = forward ? from.x + from.w : from.x
            const x2 = forward ? to.x - 3 : to.x + to.w + 3
            const yBase = from.y + from.h / 2
            const midX = (x1 + x2) / 2
            const midY = yBase + arcOffset
            const d = arcOffset === 0
              ? `M ${x1} ${yBase} L ${x2} ${yBase}`
              : `M ${x1} ${yBase} Q ${midX} ${midY} ${x2} ${yBase}`
            const labelY = arcOffset === 0 ? yBase - 11 : (yBase + midY) / 2 + (arcOffset > 0 ? 15 : -8)
            const isSel = selected?.kind === 'transition' && selected.item.id === tr.id
            const toggle = () => setSelected(isSel ? null : { kind: 'transition', item: tr })
            return (
              <g
                key={tr.id}
                className="ksd-edge"
                data-diff={tr.diff !== 'same' ? tr.diff : undefined}
                data-selected={isSel || undefined}
                role="button"
                tabIndex={0}
                aria-label={`${tr.label}: ${tr.from} → ${tr.to}`}
                aria-pressed={isSel}
                onClick={toggle}
                onKeyDown={keyActivate(toggle)}
              >
                <path d={d} fill="none" markerEnd={`url(#${arrowId})`} />
                <text x={midX} y={labelY} textAnchor="middle" className="ksd-edge-label">
                  {tr.label}{tr.roles?.length ? ` · ${tr.roles.join('/')}` : ''}
                </text>
              </g>
            )
          })}
          {machine.states.map((st) => {
            const box = positions.get(st.id)
            const isSel = selected?.kind === 'state' && selected.item.id === st.id
            const toggle = () => setSelected(isSel ? null : { kind: 'state', item: st })
            return (
              <g
                key={st.id}
                className="ksd-node"
                data-initial={st.initial || undefined}
                data-selected={isSel || undefined}
                role="button"
                tabIndex={0}
                aria-label={`${st.label} (${st.id})`}
                aria-pressed={isSel}
                onClick={toggle}
                onKeyDown={keyActivate(toggle)}
              >
                <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={8} />
                <text x={box.x + box.w / 2} y={box.y + 20} textAnchor="middle" className="ksd-node-title">{st.label}</text>
                <text x={box.x + box.w / 2} y={box.y + 35} textAnchor="middle" className="ksd-node-id">{st.id}</text>
              </g>
            )
          })}
        </svg>
      </div>
      {selected && (
        <div className="kvr-drawer" role="region" aria-label={t('状态与转换详情', 'State and transition details')}>
          <header className="kvr-drawer-head">
            <div className="kvr-drawer-title">
              <strong>
                {selected.kind === 'state'
                  ? `${selected.item.label} (${selected.item.id})`
                  : `${selected.item.label} · ${selected.item.from === '__start__' ? t('新建', 'Create') : selected.item.from} → ${selected.item.to}`}
              </strong>
              {selected.kind === 'transition' && DIFF_LABELS[selected.item.diff] && (
                <span className="kvr-pill" data-diff={selected.item.diff}>{t(...DIFF_LABELS[selected.item.diff])}</span>
              )}
            </div>
            <button type="button" className="kvr-close" aria-label={t('关闭详情', 'Close details')} onClick={() => setSelected(null)}>
              <X size={14} aria-hidden="true" />
            </button>
          </header>
          {selected.kind === 'state' ? (
            <p className="kvr-sub">
              {selected.item.initial
                ? t('记录创建时可进入的初始状态。', 'Initial state entered upon creation.')
                : t('通过下方规则转换到达的状态。', 'State reached through transitions below.')}
            </p>
          ) : (
            <>
              {selected.item.roles?.length > 0 && (
                <p className="kvr-sub">{t('允许角色', 'Allowed roles')}: {selected.item.roles.join(t('、', ', '))}</p>
              )}
              {selected.item.dslSnippet && <pre className="kvr-snippet"><code>{selected.item.dslSnippet}</code></pre>}
              {selected.item.sourceQuotes?.length > 0 && (
                <div className="kvr-quotes">
                  <small>{t('原话依据', 'Source quotes')}</small>
                  {selected.item.sourceQuotes.map((q, i) => <blockquote key={i}>{q}</blockquote>)}
                </div>
              )}
              {onRule && selected.item.command && (
                <button type="button" className="kw-detail-link" onClick={() => onRule({ group: 'commands', id: selected.item.command })}>
                  {t('在可执行契约中查看', 'Open in Executable contract')}<ArrowRight size={13} aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function KernelStateDiagram({ machines, onRule, t }) {
  if (!machines?.length) return null
  return (
    <section className="kvr-section" aria-label={t('对象状态流转', 'Entity state transitions')}>
      <header className="kvr-header">
        <div>
          <h3>{t('状态机视图', 'State machine diagram')}</h3>
          <p className="kvr-sub">{t('点击状态或转换箭头查看对应规则与出处。', 'Click a state or transition to inspect its rule and provenance.')}</p>
        </div>
      </header>
      <div className="ksd-list">
        {machines.map((machine) => (
          <StateMachineCanvas key={`${machine.entity}.${machine.field}`} {...{ machine, onRule, t }} />
        ))}
      </div>
    </section>
  )
}
