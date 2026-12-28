import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowsInSimple,
  ArrowsOutSimple,
  ChatCircleText,
  CheckCircle,
  Database,
  FlowArrow,
  GitBranch,
  Key,
  Lock,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Prohibit,
  ShieldCheck,
  SquaresFour,
  WarningCircle,
  X,
} from '@phosphor-icons/react'
import { buildBlueprintModel } from './kernel-blueprint-model.mjs'
import './kernel-blueprint.css'

const DIFF_META = {
  added: { zh: '新增', en: 'Added' },
  changed: { zh: '调整', en: 'Changed' },
  frozen: { zh: '未变', en: 'Locked' },
}

function DiffBadge({ diff, hasDiff, t }) {
  if (!hasDiff || !diff || diff === 'frozen') return null
  const meta = DIFF_META[diff]
  if (!meta) return null
  return <span className={`kbp-diff is-${diff}`}>{t(meta.zh, meta.en)}</span>
}

function kindLabel(kind, t) {
  if (kind === 'create') return t('新建', 'Create')
  if (kind === 'delete') return t('删除', 'Delete')
  return t('办理/更新', 'Update')
}

function SystemMapView({
  model,
  collapsedSubs,
  onToggleSub,
  selected,
  onSelect,
  onDrillEntity,
  zoom,
  t,
}) {
  const stageRef = useRef(null)
  const nodeRefs = useRef(new Map())
  const [edgesSvg, setEdgesSvg] = useState({ width: 0, height: 0, paths: [] })
  const [hoveredId, setHoveredId] = useState(null)

  const setNodeRef = useCallback((key, el) => {
    if (el) nodeRefs.current.set(key, el)
    else nodeRefs.current.delete(key)
  }, [])

  // Compute displayed edges: if a subsystem is collapsed, anchor to sub:<subId>; else ent:<entId>
  const displayedRelations = useMemo(() => {
    const entToSub = new Map(model.entities.map((e) => [e.id, e.subsystemId]))
    const out = []
    const rolled = new Map()
    for (const rel of model.relations) {
      const fromSub = entToSub.get(rel.from)
      const toSub = entToSub.get(rel.to)
      const fromKey = collapsedSubs.has(fromSub) ? `sub:${fromSub}` : `ent:${rel.from}`
      const toKey = collapsedSubs.has(toSub) ? `sub:${toSub}` : `ent:${rel.to}`
      if (fromKey === toKey) continue // internal edge inside a collapsed subsystem
      const dedupKey = `${rel.kind}:${fromKey}->${toKey}:${rel.label}`
      if (rolled.has(dedupKey)) continue
      rolled.set(dedupKey, true)
      out.push({ ...rel, fromKey, toKey })
    }
    return out
  }, [model, collapsedSubs])

  const measureEdges = useCallback(() => {
    const stage = stageRef.current
    if (!stage) return
    const sRect = stage.getBoundingClientRect()
    const scale = zoom || 1
    const w = Math.max(stage.scrollWidth, Math.round(sRect.width / scale))
    const h = Math.max(stage.scrollHeight, Math.round(sRect.height / scale))

    const boxOf = (key) => {
      const el = nodeRefs.current.get(key)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        x: (r.left - sRect.left) / scale,
        y: (r.top - sRect.top) / scale,
        w: r.width / scale,
        h: r.height / scale,
      }
    }

    // Group parallel edges between same node pair so curves separate cleanly
    const pairCount = new Map()
    const pairIndex = new Map()
    for (const rel of displayedRelations) {
      const pk = [rel.fromKey, rel.toKey].sort().join('||')
      pairCount.set(pk, (pairCount.get(pk) || 0) + 1)
    }

    const paths = []
    for (const rel of displayedRelations) {
      const a = boxOf(rel.fromKey)
      const b = boxOf(rel.toKey)
      if (!a || !b) continue
      const pk = [rel.fromKey, rel.toKey].sort().join('||')
      const idx = pairIndex.get(pk) || 0
      pairIndex.set(pk, idx + 1)
      const total = pairCount.get(pk) || 1
      const acx = a.x + a.w / 2
      const acy = a.y + a.h / 2
      const bcx = b.x + b.w / 2
      const bcy = b.y + b.h / 2
      const dx = bcx - acx
      const dy = bcy - acy

      let x1, y1, x2, y2, cx1, cy1, cx2, cy2, lx, ly
      if (Math.abs(dx) >= Math.abs(dy)) {
        // Horizontal routing: separate parallel pills cleanly vertically (> pill height 22px)
        const hSpread = (idx - (total - 1) / 2) * 34
        const right = dx >= 0
        x1 = right ? a.x + a.w : a.x
        y1 = acy + hSpread * 0.45
        x2 = right ? b.x - 4 : b.x + b.w + 4
        y2 = bcy + hSpread * 0.45
        const midX = (x1 + x2) / 2
        cx1 = midX
        cy1 = y1 + hSpread * 0.65
        cx2 = midX
        cy2 = y2 + hSpread * 0.65
        lx = midX
        ly = (y1 + y2) / 2 + hSpread * 0.55
      } else {
        // Vertical routing: separate parallel pills widely horizontally so labels never collide
        const vSpread = (idx - (total - 1) / 2) * 118
        const down = dy >= 0
        const maxAnchorOffset = Math.max(40, Math.min(a.w, b.w) * 0.36)
        const anchorShift = Math.max(-maxAnchorOffset, Math.min(maxAnchorOffset, vSpread * 0.72))
        x1 = acx + anchorShift
        y1 = down ? a.y + a.h : a.y
        x2 = bcx + anchorShift
        y2 = down ? b.y - 4 : b.y + b.h + 4
        const midY = (y1 + y2) / 2
        cx1 = x1 + vSpread * 0.16
        cy1 = midY
        cx2 = x2 + vSpread * 0.16
        cy2 = midY
        lx = (x1 + x2) / 2 + vSpread * 0.18
        ly = midY
      }

      paths.push({
        rel,
        d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`,
        lx,
        ly,
      })
    }
    setEdgesSvg({ width: w, height: h, paths })
  }, [displayedRelations, zoom])

  useLayoutEffect(() => {
    measureEdges()
    const raf = requestAnimationFrame(measureEdges)
    return () => cancelAnimationFrame(raf)
  }, [measureEdges, model, collapsedSubs])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measureEdges())
    ro.observe(stage)
    window.addEventListener('resize', measureEdges)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measureEdges)
    }
  }, [measureEdges])

  const focusNodeKey = hoveredId || (selected?.kind === 'entity' ? `ent:${selected.data.id}` : selected?.kind === 'subsystem' ? `sub:${selected.data.id}` : null)
  const focusRelId = selected?.kind === 'relation' ? selected.data.id : null

  return (
    <div className="kbp-canvas-scroll" data-testid="blueprint-system-map">
      <div
        className="kbp-stage"
        ref={stageRef}
        style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
      >
        <div
          className="kbp-subsystems-grid"
          style={{
            gridTemplateColumns: model.subsystems.length >= 2
              ? `repeat(${Math.min(2, model.subsystems.length)}, minmax(220px, 1fr))`
              : 'minmax(320px, 720px)',
          }}
        >
          {model.subsystems.map((sub) => {
            const isCollapsed = collapsedSubs.has(sub.id)
            const isSubSelected = selected?.kind === 'subsystem' && selected.data.id === sub.id
            return (
              <section
                key={sub.id}
                ref={(el) => setNodeRef(`sub:${sub.id}`, el)}
                className={`kbp-subsystem ${isCollapsed ? 'is-collapsed' : ''} ${isSubSelected ? 'is-selected' : ''}`}
                data-diff={model.hasDiff ? sub.diff : undefined}
                data-subsystem-id={sub.id}
              >
                <header
                  className="kbp-sub-head"
                  onClick={() => onSelect({ kind: 'subsystem', data: sub })}
                >
                  <div className="kbp-sub-title">
                    <span className="kbp-sub-icon" aria-hidden="true"><SquaresFour size={15} weight="duotone" /></span>
                    <strong>{sub.title}</strong>
                    <DiffBadge diff={sub.diff} hasDiff={model.hasDiff} t={t} />
                  </div>
                  <div className="kbp-sub-meta">
                    <span>{t(`${sub.entities.length} 对象`, `${sub.entities.length} entities`)}</span>
                    {model.subsystems.length >= 2 && (
                      <button
                        type="button"
                        className="kbp-icon-btn"
                        title={isCollapsed ? t('展开子系统', 'Expand subsystem') : t('折叠子系统', 'Collapse subsystem')}
                        onClick={(e) => { e.stopPropagation(); onToggleSub(sub.id) }}
                      >
                        {isCollapsed ? <ArrowsOutSimple size={13} /> : <ArrowsInSimple size={13} />}
                      </button>
                    )}
                  </div>
                </header>

                {isCollapsed ? (
                  <div
                    className="kbp-sub-collapsed-body"
                    onClick={() => onToggleSub(sub.id)}
                  >
                    <p>{sub.entities.map((e) => e.label).join(' · ')}</p>
                    <small>{t(`${sub.commandCount} 项操作 · ${sub.roleCount} 类角色 · 点击展开`, `${sub.commandCount} actions · ${sub.roleCount} roles · click to expand`)}</small>
                  </div>
                ) : (
                  <div className="kbp-entities-list">
                    {sub.entities.map((ent) => {
                      const entKey = `ent:${ent.id}`
                      const isSel = selected?.kind === 'entity' && selected.data.id === ent.id
                      const visibleFields = ent.fields.slice(0, 4)
                      const extraFields = Math.max(0, ent.fields.length - visibleFields.length)
                      return (
                        <article
                          key={ent.id}
                          ref={(el) => setNodeRef(entKey, el)}
                          className={`kbp-entity-card ${isSel ? 'is-selected' : ''}`}
                          data-diff={model.hasDiff ? ent.diff : undefined}
                          data-entity-id={ent.id}
                          tabIndex={0}
                          onMouseEnter={() => setHoveredId(entKey)}
                          onMouseLeave={() => setHoveredId(null)}
                          onClick={() => onSelect({ kind: 'entity', data: ent })}
                          onDoubleClick={() => onDrillEntity(ent.id)}
                        >
                          <div className="kbp-ent-top">
                            <div className="kbp-ent-name">
                              <Database size={14} weight="duotone" className="kbp-ent-ico" aria-hidden="true" />
                              <strong>{ent.label}</strong>
                              <DiffBadge diff={ent.diff} hasDiff={model.hasDiff} t={t} />
                              {model.hasDiff && ent.diff === 'frozen' && (
                                <span className="kbp-lock-ico" title={t('本轮冻结保护未改动', 'Frozen & untouched this round')}>
                                  <Lock size={11} />
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="kbp-drill-btn"
                              title={t('下钻查看该模块的业务流转泳道', 'Drill down to role swimlane')}
                              onClick={(e) => { e.stopPropagation(); onDrillEntity(ent.id) }}
                            >
                              {t('流程', 'Flow')}
                              <ArrowRight size={11} />
                            </button>
                          </div>

                          <div className="kbp-ent-fields">
                            {visibleFields.map((f) => (
                              <span
                                key={f.id}
                                className={`kbp-field-chip ${f.refTarget ? 'is-ref' : ''}`}
                                data-diff={model.hasDiff && f.diff !== 'frozen' ? f.diff : undefined}
                              >
                                {f.refTarget && <Key size={10} aria-hidden="true" />}
                                {f.label}
                              </span>
                            ))}
                            {extraFields > 0 && <span className="kbp-field-more">+{extraFields}</span>}
                          </div>

                          <div className="kbp-ent-foot">
                            <span>{t(`${ent.roles.length} 角色`, `${ent.roles.length} roles`)}</span>
                            <span>·</span>
                            <span>{t(`${ent.commandCount} 动作`, `${ent.commandCount} actions`)}</span>
                            {ent.invariantCount > 0 && (
                              <>
                                <span>·</span>
                                <span>{t(`${ent.invariantCount} 约束`, `${ent.invariantCount} rules`)}</span>
                              </>
                            )}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            )
          })}
        </div>

        {/* Live Bezier Relationship Overlay */}
        {edgesSvg.paths.length > 0 && (
          <svg
            className="kbp-edges-svg"
            width={edgesSvg.width}
            height={edgesSvg.height}
            viewBox={`0 0 ${edgesSvg.width} ${edgesSvg.height}`}
            aria-label={t('模块关系连线', 'Entity relationship edges')}
          >
            <defs>
              <marker id="kbp-arrow-ref" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M 1 1 L 7 4 L 1 7" fill="none" stroke="#3b82f6" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
              <marker id="kbp-arrow-rule" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M 1 1 L 7 4 L 1 7" fill="none" stroke="#d97706" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            </defs>
            {edgesSvg.paths.map(({ rel, d, lx, ly }) => {
              const isSel = focusRelId === rel.id
              const isLinked = focusNodeKey && (rel.fromKey === focusNodeKey || rel.toKey === focusNodeKey)
              const isDim = (focusNodeKey && !isLinked) || (focusRelId && !isSel)
              return (
                <g
                  key={rel.id}
                  className={`kbp-edge is-${rel.kind} ${isSel ? 'is-selected' : ''} ${isLinked ? 'is-linked' : ''} ${isDim ? 'is-dim' : ''}`}
                  onClick={() => onSelect({ kind: 'relation', data: rel })}
                >
                  <path d={d} className="kbp-edge-hit" fill="none" />
                  <path
                    d={d}
                    className="kbp-edge-stroke"
                    fill="none"
                    markerEnd={rel.kind === 'rule' ? 'url(#kbp-arrow-rule)' : 'url(#kbp-arrow-ref)'}
                  />
                  <g transform={`translate(${lx.toFixed(1)}, ${ly.toFixed(1)})`} className="kbp-edge-badge">
                    {(() => {
                      const text = rel.label || ''
                      const cjk = (text.match(/[\u3000-\u9fff\uff00-\uffef]/gu) || []).length
                      const other = text.length - cjk
                      const pillW = Math.max(56, Math.round(cjk * 11.2 + other * 6.8 + 20))
                      return (
                        <rect
                          x={-pillW / 2}
                          y={-11}
                          width={pillW}
                          height={22}
                          rx={11}
                        />
                      )
                    })()}
                    <text textAnchor="middle" dy="3.5">{rel.label}</text>
                  </g>
                </g>
              )
            })}
          </svg>
        )}

        {/* Bottom concise legend */}
        <div className="kbp-map-legend">
          <span><i className="kbp-line-sample is-ref" />{t('数据关联（外键引用）', 'Data reference (FK)')}</span>
          <span><i className="kbp-line-sample is-rule" />{t('跨模块业务约束 / 额度校验', 'Cross-module guard / quota')}</span>
          <span className="kbp-legend-tip">{t('点击任意卡片或连线查看详情 · 双击模块进入业务泳道', 'Click any card or line for details · Double-click module for workflow swimlane')}</span>
        </div>
      </div>
    </div>
  )
}

function SwimlaneView({ model, entityId, onSelectEntity, selected, onSelect, t }) {
  const data = model.swimlanesByEntity[entityId] || Object.values(model.swimlanesByEntity)[0]
  if (!data) return null

  return (
    <div className="kbp-swimlane-wrap" data-testid="blueprint-swimlane-view">
      {/* Module Switcher Strip */}
      <div className="kbp-module-bar" role="tablist" aria-label={t('选择业务模块', 'Select business module')}>
        {model.subsystems.map((sub) => (
          <div key={sub.id} className="kbp-module-group">
            {model.subsystems.length >= 2 && <span className="kbp-module-group-tag">{sub.title}</span>}
            {sub.entities.map((ent) => (
              <button
                key={ent.id}
                type="button"
                role="tab"
                className={`kbp-module-pill ${ent.id === data.entity.id ? 'active' : ''}`}
                aria-selected={ent.id === data.entity.id}
                onClick={() => onSelectEntity(ent.id)}
              >
                <span>{ent.label}</span>
                <DiffBadge diff={ent.diff} hasDiff={model.hasDiff} t={t} />
              </button>
            ))}
          </div>
        ))}
      </div>

      {/* State Lifecycle Strip */}
      {data.lifecycle && (
        <section className="kbp-lifecycle-card">
          <div className="kbp-lifecycle-head">
            <FlowArrow size={14} weight="bold" aria-hidden="true" />
            <strong>{t(`状态流转（${data.lifecycle.fieldLabel}）`, `Lifecycle (${data.lifecycle.fieldLabel})`)}</strong>
          </div>
          <div className="kbp-lifecycle-track">
            {data.lifecycle.states.map((st, idx) => (
              <React.Fragment key={st.id}>
                <span className={`kbp-state-node ${st.initial ? 'is-initial' : ''}`}>
                  {st.initial && <small>{t('初始', 'Start')}</small>}
                  {st.label}
                </span>
                {idx < data.lifecycle.states.length - 1 && (
                  <ArrowRight size={14} className="kbp-state-arrow" aria-hidden="true" />
                )}
              </React.Fragment>
            ))}
          </div>
        </section>
      )}

      {/* Role Swimlanes */}
      <div className="kbp-lanes">
        {data.lanes.map((lane) => (
          <section key={lane.id} className="kbp-lane" data-role-id={lane.id}>
            <div className="kbp-lane-role">
              <div className="kbp-lane-role-top">
                <strong>{lane.label}</strong>
                {lane.isAdded && <span className="kbp-diff is-added">{t('新增', 'New')}</span>}
              </div>
              <span className={`kbp-read-pill is-${lane.readScope}`}>{lane.readLabel}</span>
            </div>

            <div className="kbp-lane-track">
              {lane.actions.length === 0 ? (
                <div className="kbp-lane-readonly">
                  {t('此角色仅查看数据，不执行写入动作', 'Read-only access on this module')}
                </div>
              ) : (
                lane.actions.map((act, idx) => {
                  const isSel = selected?.kind === 'action' && selected.data.id === act.id
                  return (
                    <React.Fragment key={act.id}>
                      <button
                        type="button"
                        className={`kbp-action-card is-${act.kind} ${isSel ? 'is-selected' : ''}`}
                        data-diff={model.hasDiff ? act.diff : undefined}
                        onClick={() => onSelect({ kind: 'action', data: { ...act, roleLabel: lane.label, entityLabel: data.entity.label } })}
                      >
                        <div className="kbp-action-top">
                          <span className="kbp-action-kind">{kindLabel(act.kind, t)}</span>
                          <DiffBadge diff={act.diff} hasDiff={model.hasDiff} t={t} />
                        </div>
                        <strong>{act.label}</strong>
                        {act.guards.length > 0 && (
                          <div className="kbp-guard-chips">
                            {act.guards.map((g, gi) => (
                              <span key={gi} className={`kbp-guard-chip is-${g.kind}`}>
                                <ShieldCheck size={11} weight="fill" aria-hidden="true" />
                                {g.text}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                      {idx < lane.actions.length - 1 && (
                        <ArrowRight size={14} className="kbp-action-arrow" aria-hidden="true" />
                      )}
                    </React.Fragment>
                  )
                })
              )}
            </div>
          </section>
        ))}
      </div>

      {/* Denied roles + Invariants + Cross-module links */}
      <div className="kbp-swimlane-foot">
        {data.deniedRoles.length > 0 && (
          <div className="kbp-foot-strip is-deny">
            <Prohibit size={14} weight="bold" aria-hidden="true" />
            <span>{t('无权访问角色：', 'Restricted roles: ')}<strong>{data.deniedRoles.map((r) => r.label).join('、')}</strong></span>
          </div>
        )}
        {data.invariants.length > 0 && (
          <div className="kbp-foot-strip">
            <ShieldCheck size={14} weight="duotone" aria-hidden="true" />
            <span>{t('全表硬性约束：', 'Hard invariants: ')}</span>
            <div className="kbp-foot-pills">
              {data.invariants.map((inv) => (
                <button
                  key={inv.id}
                  type="button"
                  className="kbp-foot-pill"
                  onClick={() => onSelect({ kind: 'invariant', data: { ...inv, entityLabel: data.entity.label } })}
                >
                  {inv.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function BlueprintInspector({ selected, onClose, onCite, onDrillEntity, t }) {
  if (!selected) return null
  const { kind, data } = selected

  const citeQuote = () => {
    if (kind === 'subsystem') return t(`子系统「${data.title}」`, `Subsystem "${data.title}"`)
    if (kind === 'entity') return t(`业务模块「${data.label}」`, `Entity "${data.label}"`)
    if (kind === 'relation') return t(`关系「${data.fromLabel} → ${data.toLabel}（${data.label}）」`, `Relation "${data.fromLabel} → ${data.toLabel} (${data.label})"`)
    if (kind === 'action') return t(`动作「${data.roleLabel} · ${data.label}」`, `Action "${data.roleLabel} · ${data.label}"`)
    if (kind === 'invariant') return t(`约束「${data.label}」`, `Constraint "${data.label}"`)
    return data.label || data.title || ''
  }

  const layerTag = {
    subsystem: t('4A · 应用子系统 (AA)', '4A · Subsystem (AA)'),
    entity: t('4A · 核心数据对象 (DA)', '4A · Data Entity (DA)'),
    relation: data.kind === 'rule' ? t('4A · 跨模块业务约束 (BA)', '4A · Cross-Module Guard (BA)') : t('4A · 数据关联关系 (DA)', '4A · Foreign Key (DA)'),
    action: t('4A · 业务动作与守卫 (BA)', '4A · Business Action (BA)'),
    invariant: t('4A · 硬性不变量约束 (DA)', '4A · Hard Invariant (DA)'),
  }[kind]

  return (
    <aside className="kbp-inspector" data-testid="blueprint-inspector" aria-label={t('蓝图节点详情', 'Blueprint detail inspector')}>
      <header className="kbp-insp-head">
        <div>
          <span className="kbp-insp-layer">{layerTag}</span>
          <h3>{kind === 'relation' ? `${data.fromLabel} → ${data.toLabel}` : (data.label || data.title)}</h3>
        </div>
        <button type="button" className="kbp-icon-btn" onClick={onClose} aria-label={t('关闭详情', 'Close inspector')}>
          <X size={15} />
        </button>
      </header>

      <div className="kbp-insp-body">
        {kind === 'relation' && (
          <div className="kbp-insp-block">
            <h4>{t('关系说明', 'Relationship')}</h4>
            <p>{data.detail}</p>
          </div>
        )}

        {kind === 'subsystem' && (
          <div className="kbp-insp-block">
            <h4>{t('包含模块', 'Included modules')}</h4>
            <div className="kbp-insp-chips">
              {data.entities.map((e) => (
                <button key={e.id} type="button" className="kbp-insp-chip-btn" onClick={() => onDrillEntity(e.id)}>
                  {e.label} →
                </button>
              ))}
            </div>
          </div>
        )}

        {kind === 'entity' && (
          <>
            <div className="kbp-insp-block">
              <h4>{t(`核心字段（${data.fields.length} 项）`, `Fields (${data.fields.length})`)}</h4>
              <ul className="kbp-insp-fields">
                {data.fields.map((f) => (
                  <li key={f.id}>
                    <span>{f.label}{f.required ? ' *' : ''}</span>
                    <code>{f.refTarget ? `→ ${f.refTargetLabel}` : f.type}</code>
                  </li>
                ))}
              </ul>
            </div>
            {data.roles.length > 0 && (
              <div className="kbp-insp-block">
                <h4>{t('参与角色', 'Roles')}</h4>
                <div className="kbp-insp-chips">
                  {data.roles.map((r) => <span key={r.id} className="kbp-insp-chip">{r.label}</span>)}
                </div>
              </div>
            )}
          </>
        )}

        {kind === 'action' && (
          <>
            <div className="kbp-insp-block">
              <h4>{t('执行角色与模块', 'Actor & module')}</h4>
              <p>{data.roleLabel} · {data.entityLabel}</p>
            </div>
            {data.guards?.length > 0 && (
              <div className="kbp-insp-block">
                <h4>{t('触发的规则护栏', 'Guard checks')}</h4>
                <ul className="kbp-insp-list">
                  {data.guards.map((g, i) => <li key={i}>{g.text}</li>)}
                </ul>
              </div>
            )}
            {data.inputs?.length > 0 && (
              <div className="kbp-insp-block">
                <h4>{t('需要填写的输入', 'Inputs')}</h4>
                <div className="kbp-insp-chips">
                  {data.inputs.map((inp) => (
                    <span key={inp.id} className="kbp-insp-chip">{inp.label}{inp.required ? ' *' : ''}</span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {Array.isArray(data.quotes) && data.quotes.length > 0 && (
          <div className="kbp-insp-block">
            <h4>{t('原话依据', 'Source requirements')}</h4>
            {data.quotes.map((q, i) => (
              <blockquote key={i} className="kbp-quote">{q}</blockquote>
            ))}
          </div>
        )}
      </div>

      <footer className="kbp-insp-foot">
        {kind === 'entity' && (
          <button type="button" className="kbp-btn-secondary" onClick={() => onDrillEntity(data.id)}>
            <FlowArrow size={14} />
            {t('查看业务泳道', 'View swimlane')}
          </button>
        )}
        {onCite && (
          <button
            type="button"
            className="kbp-btn-primary"
            data-testid="blueprint-cite-btn"
            onClick={() => onCite({
              kind: 'blueprint',
              quote: citeQuote(),
              targetKind: kind,
              targetId: data.id,
            })}
          >
            <ChatCircleText size={14} weight="bold" />
            {t('引用到对话修改', 'Cite in chat')}
          </button>
        )}
      </footer>
    </aside>
  )
}

export function KernelBlueprintCanvas({
  spec,
  previous = null,
  isPreview = false,
  isHistory = false,
  onBackToPrototype,
  onCiteToChat,
  t,
  en = false,
}) {
  const zh = !en
  const model = useMemo(() => buildBlueprintModel({ spec, previous, zh }), [spec, previous, zh])
  const [viewMode, setViewMode] = useState('system') // 'system' | 'swimlane'
  const [activeEntityId, setActiveEntityId] = useState(null)
  const [collapsedSubs, setCollapsedSubs] = useState(() => new Set())
  const [selected, setSelected] = useState(null)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    setSelected(null)
    if (model?.entities?.length) {
      setActiveEntityId((cur) => (model.entities.some((e) => e.id === cur) ? cur : model.entities[0].id))
    }
  }, [model])

  if (!model) {
    return (
      <div className="kbp-empty">
        <p>{t('提交首轮业务需求后，这里将自动生成 4A × C4 交互式项目蓝图。', 'Submit your first requirement to generate the interactive 4A x C4 Project Blueprint.')}</p>
      </div>
    )
  }

  const toggleSub = (subId) => {
    setCollapsedSubs((prev) => {
      const next = new Set(prev)
      if (next.has(subId)) next.delete(subId)
      else next.add(subId)
      return next
    })
  }

  const allCollapsed = model.subsystems.length >= 2 && model.subsystems.every((s) => collapsedSubs.has(s.id))
  const toggleAllSubs = () => {
    setCollapsedSubs(allCollapsed ? new Set() : new Set(model.subsystems.map((s) => s.id)))
  }

  const handleDrillEntity = (eid) => {
    setActiveEntityId(eid)
    setViewMode('swimlane')
    setSelected(null)
  }

  const versionTag = isPreview
    ? t(`预览中 · 基于 V${previous?.number ?? model.version}`, `Preview · from V${previous?.number ?? model.version}`)
    : isHistory
      ? t(`历史版本只读 · V${model.version}`, `History read-only · V${model.version}`)
      : `V${model.version}`

  return (
    <section className="kbp-root" data-testid="project-blueprint-canvas" aria-label={t('项目蓝图', 'Project blueprint')}>
      <header className="kbp-toolbar">
        <div className="kbp-toolbar-left">
          <div className="kbp-seg" role="tablist" aria-label={t('切换蓝图视角', 'Switch blueprint view')}>
            <button
              type="button"
              role="tab"
              data-testid="blueprint-tab-system"
              aria-selected={viewMode === 'system'}
              className={viewMode === 'system' ? 'active' : ''}
              onClick={() => { setViewMode('system'); setSelected(null) }}
            >
              <SquaresFour size={14} weight="duotone" />
              {t('系统结构图', 'System Map')}
            </button>
            <button
              type="button"
              role="tab"
              data-testid="blueprint-tab-swimlane"
              aria-selected={viewMode === 'swimlane'}
              className={viewMode === 'swimlane' ? 'active' : ''}
              onClick={() => { setViewMode('swimlane'); setSelected(null) }}
            >
              <FlowArrow size={14} weight="duotone" />
              {t('业务泳道图', 'Workflow Swimlane')}
            </button>
          </div>

          {(isPreview || isHistory) ? (
            <span className={`kbp-ver-pill ${isHistory ? 'is-history' : 'is-preview'}`}>
              {isPreview && <GitBranch size={12} />}
              {versionTag}
            </span>
          ) : (
            <span className="kbp-ver-pill is-summary">
              {model.summary.subsystemCount > 1
                ? t(`${model.summary.subsystemCount} 子系统 · ${model.summary.entityCount} 对象 · ${model.summary.roleCount} 角色`,
                    `${model.summary.subsystemCount} subsystems · ${model.summary.entityCount} entities · ${model.summary.roleCount} roles`)
                : t(`${model.summary.entityCount} 对象 · ${model.summary.roleCount} 角色 · ${model.summary.commandCount} 动作`,
                    `${model.summary.entityCount} entities · ${model.summary.roleCount} roles · ${model.summary.commandCount} actions`)}
            </span>
          )}

          {model.summary.verificationText && (
            <span className="kbp-verify-pill" data-ok={model.summary.verificationOk ? 'true' : 'false'}>
              {model.summary.verificationOk ? <CheckCircle size={12} weight="fill" /> : <WarningCircle size={12} weight="fill" />}
              {model.summary.verificationText}
            </span>
          )}
        </div>

        <div className="kbp-toolbar-right">
          {model.hasDiff && (
            <div className="kbp-diff-legend" aria-label={t('本轮变更图例', 'Diff legend')}>
              <span className="is-added"><i></i>{t('新增', 'Added')}</span>
              <span className="is-changed"><i></i>{t('调整', 'Changed')}</span>
              <span className="is-frozen"><i></i>{t('未变', 'Locked')}</span>
            </div>
          )}

          {viewMode === 'system' && model.subsystems.length >= 2 && (
            <button type="button" className="kbp-tool-btn" onClick={toggleAllSubs}>
              {allCollapsed ? <ArrowsOutSimple size={13} /> : <ArrowsInSimple size={13} />}
              {allCollapsed ? t('展开全部', 'Expand all') : t('总览折叠', 'Collapse all')}
            </button>
          )}

          {viewMode === 'system' && (
            <div className="kbp-zoom">
              <button type="button" className="kbp-icon-btn" aria-label={t('缩小', 'Zoom out')} onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.1).toFixed(2)))}>
                <MagnifyingGlassMinus size={14} />
              </button>
              <button type="button" className="kbp-zoom-val" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
              <button type="button" className="kbp-icon-btn" aria-label={t('放大', 'Zoom in')} onClick={() => setZoom((z) => Math.min(1.25, +(z + 0.1).toFixed(2)))}>
                <MagnifyingGlassPlus size={14} />
              </button>
            </div>
          )}

          {isHistory && onBackToPrototype && (
            <button type="button" className="kbp-tool-btn" onClick={onBackToPrototype}>
              {t('返回当前版', 'Back to active')}
            </button>
          )}
        </div>
      </header>

      <div className="kbp-workspace">
        <div className="kbp-main">
          {viewMode === 'system' ? (
            <SystemMapView
              model={model}
              collapsedSubs={collapsedSubs}
              onToggleSub={toggleSub}
              selected={selected}
              onSelect={setSelected}
              onDrillEntity={handleDrillEntity}
              zoom={zoom}
              t={t}
            />
          ) : (
            <SwimlaneView
              model={model}
              entityId={activeEntityId}
              onSelectEntity={(eid) => { setActiveEntityId(eid); setSelected(null) }}
              selected={selected}
              onSelect={setSelected}
              t={t}
            />
          )}
        </div>

        <BlueprintInspector
          selected={selected}
          onClose={() => setSelected(null)}
          onCite={onCiteToChat}
          onDrillEntity={handleDrillEntity}
          t={t}
        />
      </div>
    </section>
  )
}
