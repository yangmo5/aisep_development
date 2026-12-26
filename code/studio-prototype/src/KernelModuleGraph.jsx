import React, { useId, useMemo, useState } from 'react'
import { ArrowRight, X } from '@phosphor-icons/react'
import './kernel-visual-rules.css'

const ACCESS_LABELS = {
  allow: ['允许', 'Allowed'],
  owner: ['仅本人', 'Own only'],
  guarded: ['按条件', 'Conditional'],
  deny: ['禁止', 'Denied'],
}
const DIFF_LABELS = {
  added: ['新增', 'Added'],
  changed: ['变更', 'Changed'],
  removed: ['移除', 'Removed'],
}
const VERIFY_LABELS = {
  verified: ['已核验', 'Verified'],
  violated: ['未通过', 'Violated'],
  expected: ['有预期', 'Expected'],
  untested: ['未实测', 'Untested'],
}
const DECISION_LABELS = {
  wording: ['原话', 'User wording'],
  answer: ['用户实答', 'User answer'],
  ai_default: ['AI 默认', 'AI default'],
  inferred: ['推导', 'Inferred'],
  pending: ['待确认', 'Pending'],
}

function keyActivate(handler) {
  return (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handler()
    }
  }
}

function layoutModule(mod) {
  const nodes = Array.isArray(mod.nodes) ? mod.nodes : []
  const leftNodes = nodes.filter((n) => n.kind === 'role')
  const centerNodes = nodes.filter((n) => n.kind === 'command' || n.kind === 'entity')
  const rightNodes = nodes.filter((n) => n.kind === 'state' || n.kind === 'query')

  const colW = 148
  const nodeH = 42
  const gapY = 12
  const padX = 20
  const headerY = 26
  const startY = 38
  const colGap = 86

  const maxRows = Math.max(1, leftNodes.length, centerNodes.length, rightNodes.length)
  const colH = maxRows * nodeH + Math.max(0, maxRows - 1) * gapY
  const height = Math.max(140, startY + colH + 18)
  const width = padX * 2 + colW * 3 + colGap * 2

  const positions = new Map()
  const placeColumn = (list, colIdx) => {
    const x = padX + colIdx * (colW + colGap)
    const totalH = list.length * nodeH + Math.max(0, list.length - 1) * gapY
    const offsetY = startY + (colH - totalH) / 2
    list.forEach((node, idx) => {
      positions.set(node.id, {
        x,
        y: offsetY + idx * (nodeH + gapY),
        w: colW,
        h: nodeH,
        col: colIdx,
      })
    })
  }
  placeColumn(leftNodes, 0)
  placeColumn(centerNodes, 1)
  placeColumn(rightNodes, 2)

  return { positions, width, height, colW, colGap, padX, headerY }
}

function edgePath(fromBox, toBox) {
  if (fromBox.col <= toBox.col) {
    const x1 = fromBox.col === toBox.col ? fromBox.x + fromBox.w : fromBox.x + fromBox.w
    const x2 = fromBox.col === toBox.col ? toBox.x + toBox.w : toBox.x - 3
    const y1 = fromBox.y + fromBox.h / 2
    const y2 = toBox.y + toBox.h / 2
    if (fromBox.col === toBox.col) {
      const cx = x1 + 26
      return { d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`, lx: cx - 6, ly: (y1 + y2) / 2 }
    }
    const cx = (x1 + x2) / 2
    return { d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`, lx: cx, ly: (y1 + y2) / 2 - 4 }
  }
  const x1 = fromBox.x
  const x2 = toBox.x + toBox.w + 3
  const y1 = fromBox.y + fromBox.h / 2
  const y2 = toBox.y + toBox.h / 2
  const cx = (x1 + x2) / 2
  return { d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`, lx: cx, ly: (y1 + y2) / 2 - 4 }
}

function ModuleCard({ mod, onRule, t }) {
  const arrowId = useId()
  const [selected, setSelected] = useState(null)
  const { positions, width, height, colW, colGap, padX, headerY } = useMemo(() => layoutModule(mod), [mod])
  const nodes = Array.isArray(mod.nodes) ? mod.nodes : []
  const edges = useMemo(
    () => (Array.isArray(mod.edges) ? mod.edges : []).filter((e) => positions.has(e.from) && positions.has(e.to)),
    [mod.edges, positions],
  )
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const stats = mod.stats ?? {}

  function selectItem(kind, item) {
    setSelected((prev) => (prev?.kind === kind && prev.item.id === item.id ? null : { kind, item }))
  }

  return (
    <article className="kmg-card" data-module-id={mod.id}>
      <header className="kmg-card-head">
        <div>
          <strong>{mod.label || mod.id}</strong>
          {mod.summary && <p className="kmg-summary">{mod.summary}</p>}
        </div>
        <div className="kmg-stats">
          {Number.isFinite(stats.roles) && <span>{t(`${stats.roles} 角色`, `${stats.roles} roles`)}</span>}
          {Number.isFinite(stats.commands) && <span>{t(`${stats.commands} 动作`, `${stats.commands} actions`)}</span>}
          {Number.isFinite(stats.queries) && <span>{t(`${stats.queries} 查询`, `${stats.queries} queries`)}</span>}
          {stats.changed > 0 && (
            <span className="kvr-pill" data-diff="changed">{t(`${stats.changed} 处变更`, `${stats.changed} changed`)}</span>
          )}
        </div>
      </header>

      <div className="kmg-scroll" tabIndex={0} role="region" aria-label={t(`${mod.label || mod.id} 关系图`, `${mod.label || mod.id} module graph`)}>
        <svg className="kmg-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
          <defs>
            <marker id={arrowId} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M 1 1 L 6 3.5 L 1 6" fill="none" stroke="context-stroke" strokeWidth="1.4" />
            </marker>
          </defs>
          <text x={padX + colW / 2} y={headerY - 8} textAnchor="middle" className="kmg-col-label">{t('角色', 'Roles')}</text>
          <text x={padX + colW + colGap + colW / 2} y={headerY - 8} textAnchor="middle" className="kmg-col-label">{t('动作 / 对象', 'Actions / Entities')}</text>
          <text x={padX + (colW + colGap) * 2 + colW / 2} y={headerY - 8} textAnchor="middle" className="kmg-col-label">{t('状态 / 查询', 'States / Queries')}</text>

          {edges.map((edge) => {
            const fromBox = positions.get(edge.from)
            const toBox = positions.get(edge.to)
            const { d } = edgePath(fromBox, toBox)
            const isSel = selected?.kind === 'edge' && selected.item.id === edge.id
            const isConnected = selected?.kind === 'node' && (edge.from === selected.item.id || edge.to === selected.item.id)
            const label = `${nodeById.get(edge.from)?.label || edge.from} → ${nodeById.get(edge.to)?.label || edge.to}${edge.label ? ` · ${edge.label}` : ''}`
            return (
              <g
                key={edge.id}
                className="kmg-edge"
                data-access={edge.access}
                data-diff={edge.diff && edge.diff !== 'same' ? edge.diff : undefined}
                data-verify={edge.verificationAxis}
                data-selected={isSel || undefined}
                data-connected={isConnected || undefined}
                role="button"
                tabIndex={0}
                aria-label={label}
                aria-pressed={isSel}
                onClick={() => selectItem('edge', edge)}
                onKeyDown={keyActivate(() => selectItem('edge', edge))}
              >
                <path d={d} className="kmg-edge-hit" fill="none" />
                <path d={d} className="kmg-edge-line" fill="none" markerEnd={`url(#${arrowId})`} />
              </g>
            )
          })}

          {nodes.map((node) => {
            const box = positions.get(node.id)
            if (!box) return null
            const isSel = selected?.kind === 'node' && selected.item.id === node.id
            const labelText = node.label || node.id
            const sub = node.sublabel || node.kind
            return (
              <g
                key={node.id}
                className="kmg-node"
                data-kind={node.kind}
                data-access={node.access}
                data-diff={node.diff && node.diff !== 'same' ? node.diff : undefined}
                data-selected={isSel || undefined}
                role="button"
                tabIndex={0}
                aria-label={`${labelText}${sub ? ` (${sub})` : ''}`}
                aria-pressed={isSel}
                onClick={() => selectItem('node', node)}
                onKeyDown={keyActivate(() => selectItem('node', node))}
              >
                <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={8} />
                <text x={box.x + 12} y={box.y + 18} className="kmg-node-title">
                  {labelText.length > 13 ? `${labelText.slice(0, 12)}…` : labelText}
                </text>
                <text x={box.x + 12} y={box.y + 33} className="kmg-node-sub">
                  {sub.length > 16 ? `${sub.slice(0, 15)}…` : sub}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {selected && (
        <div className="kvr-drawer" role="region" aria-label={t('关系节点与连线详情', 'Graph node and edge details')}>
          <header className="kvr-drawer-head">
            <div className="kvr-drawer-title">
              <strong>
                {selected.kind === 'node'
                  ? selected.item.label || selected.item.id
                  : `${nodeById.get(selected.item.from)?.label || selected.item.from} → ${nodeById.get(selected.item.to)?.label || selected.item.to}`}
              </strong>
              {selected.item.access && ACCESS_LABELS[selected.item.access] && (
                <span className="kvr-pill">{t(...ACCESS_LABELS[selected.item.access])}</span>
              )}
              {selected.item.diff && DIFF_LABELS[selected.item.diff] && (
                <span className="kvr-pill" data-diff={selected.item.diff}>{t(...DIFF_LABELS[selected.item.diff])}</span>
              )}
            </div>
            <button type="button" className="kvr-close" aria-label={t('关闭详情', 'Close details')} onClick={() => setSelected(null)}>
              <X size={14} aria-hidden="true" />
            </button>
          </header>

          {selected.kind === 'edge' && (
            <div className="kvr-axes">
              {selected.item.decisionAxis && DECISION_LABELS[selected.item.decisionAxis] && (
                <span className="kvr-axis" data-val={selected.item.decisionAxis}>
                  <small>{t('决策依据', 'Decision')}</small>
                  <b>{t(...DECISION_LABELS[selected.item.decisionAxis])}</b>
                </span>
              )}
              {selected.item.verificationAxis && VERIFY_LABELS[selected.item.verificationAxis] && (
                <span className="kvr-axis" data-val={selected.item.verificationAxis}>
                  <small>{t('核验状态', 'Verification')}</small>
                  <b>{t(...VERIFY_LABELS[selected.item.verificationAxis])}</b>
                </span>
              )}
            </div>
          )}

          {selected.kind === 'node' && selected.item.sublabel && (
            <p className="kvr-sub">{selected.item.sublabel}</p>
          )}
          {selected.kind === 'node' && !selected.item.dslSnippet && (() => {
            const connected = edges.filter((e) => e.from === selected.item.id || e.to === selected.item.id)
            if (!connected.length) return null
            return (
              <div className="kvr-quotes">
                <small>{t(`关联规则（${connected.length} 项）`, `Connected rules (${connected.length})`)}</small>
                <div className="kmg-stats">
                  {connected.map((edge) => {
                    const targetLabel = edge.from === selected.item.id
                      ? nodeById.get(edge.to)?.label || edge.to
                      : nodeById.get(edge.from)?.label || edge.from
                    return (
                      <button
                        key={edge.id}
                        type="button"
                        className="kvr-view-toggle"
                        onClick={() => selectItem('edge', edge)}
                      >
                        {targetLabel}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })()}
          {selected.item.dslSnippet && (
            <pre className="kvr-snippet"><code>{selected.item.dslSnippet}</code></pre>
          )}
          {Array.isArray(selected.item.sourceQuotes) && selected.item.sourceQuotes.length > 0 && (
            <div className="kvr-quotes">
              <small>{t('原话依据', 'Source quotes')}</small>
              {selected.item.sourceQuotes.map((q, i) => <blockquote key={i}>{q}</blockquote>)}
            </div>
          )}
          {onRule && selected.item.rulePath && (
            <button
              type="button"
              className="kw-detail-link"
              onClick={() => {
                const [group, id] = selected.item.rulePath.split('.')
                if (group && id) onRule({ group, id })
              }}
            >
              {t('在可执行契约中查看', 'Open in Executable contract')}
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
          {selected.kind === 'node' && !selected.item.rulePath && onRule && (selected.item.kind === 'command' || selected.item.kind === 'query') && (
            <button
              type="button"
              className="kw-detail-link"
              onClick={() => onRule({
                group: selected.item.kind === 'command' ? 'commands' : 'queries',
                id: selected.item.id.replace(/^(?:command|query|commands|queries)[:.]/, ''),
              })}
            >
              {t('在可执行契约中查看', 'Open in Executable contract')}
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </article>
  )
}

export function KernelModuleGraph({ moduleGraphs, onRule, onToggleMatrix, matrixVisible, t }) {
  const modules = Array.isArray(moduleGraphs?.modules) ? moduleGraphs.modules : []
  if (!modules.length) return null
  return (
    <section className="kvr-section" aria-label={t('模块关系图', 'Module relationship graph')} data-testid="kernel-module-graph">
      <header className="kvr-header">
        <div>
          <h3>{t('模块关系图', 'Module relationship graph')}</h3>
          <p className="kvr-sub">
            {t('按业务模块展示角色、动作、状态与查询关系；点击节点或连线查看规则片段与依据。',
              'Roles, actions, states, and queries grouped by module. Select any node or arrow for rule snippets and provenance.')}
          </p>
        </div>
        {onToggleMatrix && (
          <button type="button" className="kvr-view-toggle" data-testid="toggle-rule-matrix" onClick={onToggleMatrix}>
            {matrixVisible ? t('收起矩阵表格', 'Hide matrix table') : t('切换矩阵表格', 'Show matrix table')}
          </button>
        )}
      </header>
      <div className="kmg-list">
        {modules.map((mod) => (
          <ModuleCard key={mod.id} mod={mod} onRule={onRule} t={t} />
        ))}
      </div>
    </section>
  )
}
