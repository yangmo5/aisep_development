import React, { useMemo, useState } from 'react'
import {
  CheckCircle, Code, Cube, Database, FileText, Gauge, GitBranch, Layout, ShieldCheck, Trash, Users, WarningCircle,
} from '@phosphor-icons/react'
import { api, base } from './kernel-client.mjs'
import { stabilityReceiptView } from './kernel-stability-receipt.mjs'
import './kernel-tuple8.css'

function countPrimitives(presentation) {
  const counts = new Map()
  function walk(n) {
    if (!n || typeof n !== 'object') return
    if (n.type) counts.set(n.type, (counts.get(n.type) || 0) + 1)
    for (const k of ['children', 'headerActions', 'rowActions']) if (Array.isArray(n[k])) n[k].forEach(walk)
    for (const k of ['content', 'item']) if (n[k]) walk(n[k])
    if (Array.isArray(n.items)) n.items.forEach((it) => walk(it?.content))
    if (Array.isArray(n.steps)) n.steps.forEach((st) => walk(st?.content))
  }
  for (const v of presentation?.views || []) walk(v.root)
  return counts
}

function renderPresentationTree(node, depth = 0) {
  if (!node || typeof node !== 'object') return null
  const children = Array.isArray(node.children) ? node.children : []
  const extras = []
  if (node.content) extras.push(node.content)
  if (node.item) extras.push(node.item)
  const subNodes = [...children, ...extras]
  return (
    <li key={node.id || `${node.type}-${depth}`} className="kt8-tree-item">
      <div className="kt8-tree-row">
        <span className="kt8-prim-tag">{node.type || node.kind}</span>
        <strong>{node.label || node.title || node.triggerLabel || node.id}</strong>
        {node.id && <code className="kt8-id">#{node.id}</code>}
        {node.query && <span className="kt8-bind kt8-bind-q">query:{node.query}</span>}
        {node.command && <span className="kt8-bind kt8-bind-c">cmd:{node.command}</span>}
        {node.aggregate && <span className="kt8-bind kt8-bind-a">{node.aggregate}({node.field || '*'})</span>}
      </div>
      {subNodes.length > 0 && (
        <ul className="kt8-tree-list">
          {subNodes.map((child, idx) => renderPresentationTree(child, depth + idx + 1))}
        </ul>
      )}
    </li>
  )
}

export function KernelTuple8View({ context }) {
  const { t, revision, projectId, kernel, model } = context
  const { spec } = revision
  const contract = spec.contract || {}
  const pres = spec.presentation || null
  const receipt = spec.stabilityReceipt || null
  const stability = stabilityReceiptView(receipt, t)

  const roles = Array.isArray(contract.roles) ? contract.roles : []
  const entities = Array.isArray(contract.entities) ? contract.entities : []
  const commands = Array.isArray(contract.commands) ? contract.commands : []
  const queries = Array.isArray(contract.queries) ? contract.queries : []
  const invariants = Array.isArray(contract.invariants) ? contract.invariants : []
  const qualityContracts = Array.isArray(contract.qualityContracts) ? contract.qualityContracts : []
  const scenarios = Array.isArray(contract.scenarios) ? contract.scenarios : []
  const sources = Array.isArray(contract.sources) ? contract.sources : []
  const gaps = Array.isArray(contract.gaps) ? contract.gaps : []
  const views = Array.isArray(pres?.views) ? pres.views : []
  const overrides = Array.isArray(pres?.overrides) ? pres.overrides : []

  const [selected, setSelected] = useState(commands.length ? 'C' : 'S')
  const [removing, setRemoving] = useState(null)

  const primitiveCounts = useMemo(() => countPrimitives(pres), [pres])
  const totalPrimitives = useMemo(() => [...primitiveCounts.values()].reduce((a, b) => a + b, 0), [primitiveCounts])

  async function removeOverride(target, clearAll = false) {
    if (!projectId || !kernel?.session || removing) return
    setRemoving(clearAll ? '__all__' : target)
    try {
      await api(`${base(projectId)}/kernel`, {
        method: 'POST',
        body: { method: 'removeStyleOverride', session: kernel.session, ...(clearAll ? { clearAll: true } : { target }) },
      })
      await model?.refresh?.()
    } finally {
      setRemoving(null)
    }
  }

  const members = [
    {
      key: 'R',
      title: t('角色集合', 'Roles'),
      count: roles.length,
      Icon: Users,
      tone: 'indigo',
      summary: roles.slice(0, 3).join(' · ') || t('无', 'None'),
    },
    {
      key: 'S',
      title: t('状态模式', 'State Schema'),
      count: entities.length,
      Icon: Database,
      tone: 'blue',
      summary: entities.map((e) => `${e.id}(${(e.fields || []).length})`).slice(0, 2).join(' · ') || t('无', 'None'),
    },
    {
      key: 'C',
      title: t('业务命令', 'Commands'),
      count: commands.length,
      Icon: GitBranch,
      tone: 'emerald',
      summary: commands.map((c) => c.id).slice(0, 2).join(' · ') || t('无', 'None'),
    },
    {
      key: 'Q',
      title: t('授权查询', 'Queries'),
      count: queries.length,
      Icon: Cube,
      tone: 'cyan',
      summary: queries.map((q) => q.id).slice(0, 2).join(' · ') || t('无', 'None'),
    },
    {
      key: 'I',
      title: t('全局不变量', 'Invariants'),
      count: invariants.length,
      Icon: ShieldCheck,
      tone: 'amber',
      summary: invariants.length ? invariants.map((i) => i.id).slice(0, 2).join(' · ') : t('未记录不变量', 'No invariants recorded'),
    },
    {
      key: 'K',
      title: t('质量契约', 'Quality Contracts'),
      count: qualityContracts.length,
      Icon: Gauge,
      tone: qualityContracts.length ? 'indigo' : 'slate',
      summary: qualityContracts.length
        ? qualityContracts.map((k) => `${k.metric} ${k.operator} ${k.target}${k.unit}`).slice(0, 2).join(' · ')
        : t('未记录质量契约', 'No quality contracts recorded'),
    },
    {
      key: 'A',
      title: t('验收规范', 'Acceptance'),
      count: scenarios.length,
      Icon: CheckCircle,
      tone: 'green',
      summary: t(`${scenarios.reduce((n, s) => n + (s.steps?.length || 0), 0)} 步场景预期`, `${scenarios.reduce((n, s) => n + (s.steps?.length || 0), 0)} expected scenario steps`),
    },
    {
      key: 'P',
      title: t('表现层绑定', 'Presentation (P)'),
      count: `${views.length}v`,
      Icon: Layout,
      tone: 'purple',
      summary: pres
        ? `${pres.theme?.preset || 'native'} · ${totalPrimitives} 原语 · ${overrides.length} 样式记忆`
        : t('尚未升级为原生 P', 'Legacy HTML'),
    },
  ]

  return (
    <div className="kt8-wrap" data-testid="tuple8-dsl-dashboard">
      {/* Formal 8-tuple header strip (aligned with Paper §3.3 Eq. 3) */}
      <div className="kt8-formula-bar">
        <div className="kt8-formula">
          <span className="kt8-formula-label">{t('AISEP-RDL 形式化 8 元组规约', 'AISEP-RDL Formal 8-Tuple Model')}</span>
          <code>M = ⟨ R, S, C, Q, I, K, A, P ⟩</code>
        </div>
        <div className="kt8-formula-meta">
          <span className="kt8-chip">Schema: {contract.version || t('未记录', 'Not recorded')}</span>
          <span className="kt8-chip">V{spec.number}</span>
          <span className="kt8-chip">{t(`原话溯源 ${sources.length}`, `${sources.length} sources`)}</span>
          {pres?.theme?.preset && <span className="kt8-chip accent">Theme: {pres.theme.preset}</span>}
          <span className="kt8-chip">{Array.isArray(contract.gaps)
            ? t(`记录的诊断缺口 ${gaps.length} 项`, `${gaps.length} recorded diagnostic gaps`)
            : t('诊断缺口未记录', 'Diagnostic gaps not recorded')}</span>
        </div>
      </div>

      {/* 8-Member Interactive Bento Grid */}
      <div className="kt8-grid" role="tablist" aria-label={t('8 元组成员列表', '8-Tuple DSL Members')}>
        {members.map(({ key, title, count, Icon, tone, summary }) => (
          <button
            key={key}
            type="button"
            role="tab"
            data-testid={`tuple8-card-${key}`}
            data-tone={tone}
            aria-selected={selected === key}
            className={`kt8-card${selected === key ? ' is-active' : ''}`}
            onClick={() => setSelected(key)}
          >
            <div className="kt8-card-top">
              <span className="kt8-symbol">{key}</span>
              <span className="kt8-count">{count}</span>
            </div>
            <div className="kt8-card-title">
              <Icon size={14} aria-hidden="true" />
              <span>{title}</span>
            </div>
            <p className="kt8-card-sub" title={summary}>{summary}</p>
          </button>
        ))}
      </div>

      {/* Selected Native DSL Member Inspector */}
      <section className="kt8-detail" data-testid={`tuple8-detail-${selected}`}>
        {selected === 'R' && (
          <div className="kt8-section">
            <h3><code>R</code> · {t(`角色集合（${roles.length} 个角色）`, `Roles (${roles.length})`)}</h3>
            <div className="kt8-cards-list">
              {roles.map((role) => {
                const roleCmds = commands.filter((c) => (c.roles || []).includes(role))
                const roleQueries = queries.filter((q) => (q.roles || []).includes(role))
                const roleViews = views.filter((v) => !v.roles || v.roles.includes(role))
                return (
                  <article key={role} className="kt8-item-card">
                    <header>
                      <strong>{role}</strong>
                      <span className="kt8-chip">{roleCmds.length} {t('命令', 'cmds')} · {roleQueries.length} {t('查询', 'queries')} · {roleViews.length} {t('视图', 'views')}</span>
                    </header>
                    <div className="kt8-kv">
                      <span>{t('可执行命令：', 'Commands: ')}</span>
                      <code>{roleCmds.map((c) => c.id).join(', ') || '—'}</code>
                    </div>
                    <div className="kt8-kv">
                      <span>{t('可见查询：', 'Queries: ')}</span>
                      <code>{roleQueries.map((q) => q.id).join(', ') || '—'}</code>
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        )}

        {selected === 'S' && (
          <div className="kt8-section">
            <h3><code>S</code> · {t(`类型化状态模式（${entities.length} 个业务实体）`, `Typed State Schema (${entities.length} entities)`)}</h3>
            <div className="kt8-cards-list">
              {entities.map((ent) => (
                <article key={ent.id} className="kt8-item-card">
                  <header>
                    <strong>{ent.id}</strong>
                    <span className="kt8-chip">{(ent.fields || []).length} {t('字段', 'fields')}</span>
                  </header>
                  <table className="kt8-mini-table">
                    <thead>
                      <tr>
                        <th>{t('字段 ID', 'Field')}</th>
                        <th>{t('类型', 'Type')}</th>
                        <th>{t('约束', 'Constraints')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(ent.fields || []).map((f) => {
                        const cons = []
                        if (f.required) cons.push('required')
                        if (f.min !== undefined) cons.push(`min=${f.min}`)
                        if (f.max !== undefined) cons.push(`max=${f.max}`)
                        if (f.default !== undefined) cons.push(`default=${JSON.stringify(f.default)}`)
                        if (Array.isArray(f.values)) cons.push(`enum[${f.values.join('|')}]`)
                        return (
                          <tr key={f.id}>
                            <td><code>{f.id}</code></td>
                            <td><span className="kt8-prim-tag">{f.type}</span></td>
                            <td><code>{cons.join(' · ') || '—'}</code></td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </article>
              ))}
            </div>
          </div>
        )}

        {selected === 'C' && (
          <div className="kt8-section">
            <h3><code>C</code> · {t(`业务命令与前置守卫（${commands.length} 条命令）`, `Commands & Guards (${commands.length})`)}</h3>
            <div className="kt8-cards-list">
              {commands.map((cmd) => (
                <article key={cmd.id} className="kt8-item-card">
                  <header>
                    <strong>{cmd.id}</strong>
                    <span className="kt8-chip">roles: {(cmd.roles || []).join(', ')}</span>
                  </header>
                  {cmd.target && <div className="kt8-kv"><span>target:</span><code>{JSON.stringify(cmd.target)}</code></div>}
                  <div className="kt8-kv"><span>input:</span><code>{(cmd.input || []).map((f) => `${f.id}:${f.type}${f.required ? '*' : ''}`).join(', ') || '—'}</code></div>
                  <div className="kt8-kv"><span>guard (AST):</span><code className="kt8-ast">{JSON.stringify(cmd.guard ?? true)}</code></div>
                  <div className="kt8-kv"><span>effects:</span><code className="kt8-ast">{JSON.stringify(cmd.effects || [])}</code></div>
                  {Array.isArray(cmd.ensures) && cmd.ensures.length > 0 && (
                    <div className="kt8-kv"><span>ensures:</span><code className="kt8-ast">{JSON.stringify(cmd.ensures)}</code></div>
                  )}
                </article>
              ))}
            </div>
          </div>
        )}

        {selected === 'Q' && (
          <div className="kt8-section">
            <h3><code>Q</code> · {t(`授权查询与投影（${queries.length} 条查询）`, `Authorized Queries (${queries.length})`)}</h3>
            <div className="kt8-cards-list">
              {queries.map((q) => (
                <article key={q.id} className="kt8-item-card">
                  <header>
                    <strong>{q.id}</strong>
                    <span className="kt8-chip">entity: {q.entity} · roles: {(q.roles || []).join(', ')}</span>
                  </header>
                  <div className="kt8-kv"><span>fields:</span><code>{(q.fields || []).join(', ')}</code></div>
                  <div className="kt8-kv"><span>where (AST):</span><code className="kt8-ast">{JSON.stringify(q.where ?? true)}</code></div>
                </article>
              ))}
            </div>
          </div>
        )}

        {selected === 'I' && (
          <div className="kt8-section">
            <h3><code>I</code> · {t(`全局不变量（${invariants.length} 条）`, `Global Invariants (${invariants.length})`)}</h3>
            {invariants.length === 0 ? (
              <p className="kt8-muted">{t('当前契约没有记录单独的不变量。字段约束和命令守卫请查看 S 与 C 的具体内容。', 'No separate invariants are recorded in this contract. See S and C for recorded field constraints and command guards.')}</p>
            ) : (
              <div className="kt8-cards-list">
                {invariants.map((inv) => (
                  <article key={inv.id} className="kt8-item-card">
                    <header><strong>{inv.id}</strong></header>
                    <div className="kt8-kv"><span>check (AST):</span><code className="kt8-ast">{JSON.stringify(inv.check)}</code></div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {selected === 'K' && (
          <div className="kt8-section">
            <h3><code>K</code> · {t(`质量契约（${qualityContracts.length} 项声明）`, `Quality Contracts (${qualityContracts.length} declared)`)}</h3>
            {qualityContracts.length === 0 ? (
              <p className="kt8-muted">
                {t(
                  '当前版本未记录质量契约。判断 K 是否达标需要在目标实现和运行条件下测量。',
                  'No quality contracts are recorded for this version. Assessing K requires measurements on the target implementation under its operating conditions.',
                )}
              </p>
            ) : (
              <div className="kt8-cards-list">
                {qualityContracts.map((k) => (
                  <article key={k.id} className="kt8-item-card">
                    <header>
                      <strong>{k.label || k.id}</strong>
                      <span className="kt8-chip accent"><code>{k.metric} {k.operator} {k.target} {k.unit}</code></span>
                    </header>
                    {k.conditions && (
                      <div className="kt8-kv"><span>conditions (η):</span><code>{JSON.stringify(k.conditions)}</code></div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {selected === 'A' && (
          <div className="kt8-section">
            <h3><code>A</code> · {t(`验收规范与场景（${scenarios.length} 组）`, `Acceptance Specifications (${scenarios.length})`)}</h3>
            <div className="kt8-cards-list">
              {scenarios.map((sc) => (
                <article key={sc.id} className="kt8-item-card">
                  <header>
                    <strong>{sc.id}</strong>
                    <span className="kt8-chip ok">{(sc.steps || []).length} {t('步', 'steps')}</span>
                    {Array.isArray(sc.qualityRefs) && sc.qualityRefs.length > 0 && (
                      <span className="kt8-chip accent">κ → {sc.qualityRefs.join(', ')}</span>
                    )}
                  </header>
                  <ol className="kt8-steps-list">
                    {(sc.steps || []).map((st, idx) => (
                      <li key={idx}>
                        <code>{st.actor?.id || 'actor'} ({(st.actor?.roles || []).join(',')})</code>
                        {' → '}
                        <strong>{st.command ? `cmd:${st.command}` : st.query ? `query:${st.query}` : t('动作未记录', 'Action not recorded')}</strong>
                        {' '}
                        <span className={`kt8-chip ${st.expect?.status === 'ok' ? 'ok' : st.expect?.status ? 'warn' : ''}`}>
                          expect: {st.expect?.status || t('未记录', 'Not recorded')}{st.expect?.code ? ` (${st.expect.code})` : ''}
                        </span>
                      </li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
          </div>
        )}

        {selected === 'P' && (
          <div className="kt8-section" data-testid="dsl-presentation-view">
            <h3><code>P</code> · {t(`原生界面规约（${views.length} 个视图 · ${totalPrimitives} 个组件原语 · ${overrides.length} 条样式记忆）`, `Native Presentation (P) (${views.length} views · ${totalPrimitives} primitives · ${overrides.length} overrides)`)}</h3>
            {!pres ? (
              <p className="kt8-muted">{t('当前版本尚未使用原生 8 元组 Presentation (P) 界面规约。', 'This version does not use a native Presentation (P) spec yet.')}</p>
            ) : (
              <>
                <div className="kt8-p-meta">
                  <span className="kt8-chip accent">theme: {pres.theme?.preset || 'default'}</span>
                  <span className="kt8-chip">accent: {pres.theme?.accent || 'indigo'}</span>
                  <span className="kt8-chip">density: {pres.theme?.density || 'comfortable'}</span>
                  <span className="kt8-chip">nav: {pres.navigation || 'single'}</span>
                  {Array.isArray(pres.subsystems) && pres.subsystems.length > 0 && (
                    <span className="kt8-chip ok">
                      {t(`子系统 (${pres.subsystems.length})：${pres.subsystems.map((s) => s.title || s.id).join(' / ')}`, `Subsystems (${pres.subsystems.length}): ${pres.subsystems.map((s) => s.title || s.id).join(' / ')}`)}
                    </span>
                  )}
                  {[...primitiveCounts.entries()].map(([prim, cnt]) => (
                    <span key={prim} className="kt8-prim-tag">{prim} × {cnt}</span>
                  ))}
                </div>

                {stability && (
                  <div className="kt8-receipt" data-testid="tuple8-stability-receipt" data-verdict={stability.verdict}>
                    <ShieldCheck size={15} aria-hidden="true" />
                    <span>{stability.label}</span>
                    {stability.frozenText && <span>· {stability.frozenText}</span>}
                    {stability.styleText && <span>· {stability.styleText}</span>}
                  </div>
                )}

                {/* Style Memory overrides[] */}
                <div className="kt8-subblock">
                  <div className="kt8-subhead">
                    <h4>{t(`样式记忆 overrides[] (${overrides.length})`, `Style Memory overrides[] (${overrides.length})`)}</h4>
                    {overrides.length > 0 && (
                      <button type="button" className="kt8-link-btn" disabled={!!removing} onClick={() => removeOverride(null, true)}>
                        <Trash size={13} aria-hidden="true" />{t('清空全部', 'Clear all')}
                      </button>
                    )}
                  </div>
                  {overrides.length === 0 ? (
                    <p className="kt8-muted">{t('暂无局部样式覆盖。在原型中「选择元素」并修改颜色/字号后，样式记忆会自动持久化在这里。', 'No style overrides yet. Pick an element in the prototype to record overrides here.')}</p>
                  ) : (
                    <ul className="kt8-ovr-list">
                      {overrides.map((ov, i) => (
                        <li key={`${ov.target}-${i}`} className="kt8-ovr-row">
                          <div>
                            <code>{ov.target}</code>
                            {ov.targetLabel && <span className="kt8-ovr-label">({ov.targetLabel})</span>}
                            <div className="kt8-ovr-style"><code>{JSON.stringify(ov.style || ov.props || ov)}</code></div>
                          </div>
                          <button type="button" className="kt8-link-btn" disabled={!!removing} onClick={() => removeOverride(ov.target, false)}>
                            <Trash size={13} aria-hidden="true" />{t('移除', 'Remove')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Recursive Presentation Tree */}
                <div className="kt8-subblock">
                  <h4>{t('原生组件树 (Presentation P Tree)', 'Native Presentation (P) Component Tree')}</h4>
                  <div className="kt8-views-list">
                    {views.map((v) => (
                      <details key={v.id} open className="kt8-view-tree">
                        <summary>
                          <strong>{v.title || v.id}</strong>
                          <code>{v.id}</code>
                          {Array.isArray(v.roles) && <span className="kt8-chip">[{v.roles.join(', ')}]</span>}
                        </summary>
                        <ul className="kt8-tree-list">
                          {v.root ? renderPresentationTree(v.root, 0) : null}
                        </ul>
                      </details>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </section>

      {/* Companion Provenance (sources) & Compiler Diagnostics */}
      <details className="kt8-raw-json">
        <summary>
          {gaps.length ? <WarningCircle size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
          {t(`伴随原话溯源（${sources.length} 条）与编译诊断（${gaps.length} 项）`, `Companion Sources (${sources.length}) & Compiler Diagnostics (${gaps.length})`)}
        </summary>
        <div className="kt8-cards-list" style={{ padding: '10px 12px' }}>
          {sources.map((src) => (
            <article key={src.id} className="kt8-item-card">
              <header><code>{src.id}</code></header>
              <p className="kt8-quote">{src.text}</p>
            </article>
          ))}
          {gaps.map((g, idx) => (
            <article key={idx} className="kt8-item-card">
              <header><strong>{t('编译诊断（超出本地内核边界）', 'Compiler diagnostic')}</strong></header>
              <p className="kt8-quote">{typeof g === 'string' ? g : g.text}</p>
            </article>
          ))}
        </div>
      </details>

      {/* Collapsible Full Raw 8-Tuple JSON */}
      <details className="kt8-raw-json">
        <summary><Code size={14} aria-hidden="true" />{t('展开查看完整 8 元组原生 DSL JSON（contract + presentation）', 'Inspect raw 8-tuple DSL JSON (contract + presentation)')}</summary>
        <pre>{JSON.stringify({ contract, ...(pres && { presentation: pres }) }, null, 2)}</pre>
      </details>
    </div>
  )
}
