import React, { useState } from 'react'
import { ArrowRight, CheckCircle, LockSimple, Prohibit, ShieldCheck, X } from '@phosphor-icons/react'
import './kernel-visual-rules.css'

const ACCESS_META = {
  allow: { Icon: CheckCircle, label: ['允许', 'Allow'] },
  owner: { Icon: LockSimple, label: ['限本人', 'Owner'] },
  guarded: { Icon: ShieldCheck, label: ['条件控制', 'Guarded'] },
  deny: { Icon: Prohibit, label: ['无权', 'Deny'] },
}

const DECISION_LABELS = {
  wording: ['原话明确', 'User wording'],
  answer: ['题卡实答', 'Card answer'],
  ai_default: ['AI 默认', 'AI default'],
  inferred: ['推导', 'Inferred'],
  pending: ['待定', 'Pending'],
}

const VERIFICATION_LABELS = {
  verified: ['已实测', 'Verified'],
  expected: ['仅预期', 'Expected'],
  violated: ['有分歧', 'Violated'],
  untested: ['未测', 'Untested'],
}

const DIFF_LABELS = {
  added: ['新增', 'Added'],
  changed: ['变更', 'Changed'],
  removed: ['移除', 'Removed'],
}

export function KernelRuleMatrix({ matrix, onRule, t }) {
  const [selectedKey, setSelectedKey] = useState(null)
  if (!matrix?.roles?.length || !matrix?.columns?.length) return null

  const cellMap = new Map(matrix.cells.map((cell) => [`${cell.roleId}::${cell.columnId}`, cell]))
  const activeCell = selectedKey ? cellMap.get(selectedKey) : null
  const activeRole = activeCell && matrix.roles.find((r) => r.id === activeCell.roleId)
  const activeCol = activeCell && matrix.columns.find((c) => c.id === activeCell.columnId)

  return (
    <section className="kvr-section" aria-label={t('角色与权限矩阵', 'Role and permission matrix')}>
      <header className="kvr-header">
        <div>
          <h3>{t('权限与可见性矩阵', 'Permission & visibility matrix')}</h3>
          <p className="kvr-sub">{t('点击任意单元格查看规则片段、出处和核验状态。', 'Click any cell for its RDL snippet, provenance, and verification status.')}</p>
        </div>
        <div className="kvr-legend" aria-hidden="true">
          {Object.entries(ACCESS_META).map(([key, { Icon, label }]) => (
            <span key={key} data-access={key}>
              <Icon size={13} weight={key === 'allow' ? 'fill' : 'bold'} />
              {t(...label)}
            </span>
          ))}
        </div>
      </header>

      <div className="krm-scroll" tabIndex={0} role="region" aria-label={t('权限矩阵表格', 'Permission matrix table')}>
        <table className="krm-table">
          <thead>
            <tr>
              <th scope="col" className="krm-corner">{t('角色 / 操作', 'Role / Action')}</th>
              {matrix.columns.map((col) => (
                <th scope="col" key={col.id} className="krm-col-head" data-removed={col.removed || undefined}>
                  <span className="krm-col-kind">{col.kind === 'query' ? t('查', 'Read') : t('写', 'Act')}</span>
                  <span className="krm-col-label" title={col.label}>{col.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.roles.map((role) => (
              <tr key={role.id} data-removed={role.removed || undefined}>
                <th scope="row" className="krm-role-head">
                  <span>{role.label}</span>
                  <code>{role.id}</code>
                </th>
                {matrix.columns.map((col) => {
                  const key = `${role.id}::${col.id}`
                  const cell = cellMap.get(key)
                  if (!cell) return <td key={key}>—</td>
                  const meta = ACCESS_META[cell.access] ?? ACCESS_META.deny
                  const Icon = meta.Icon
                  const isSelected = selectedKey === key
                  const diffLabel = DIFF_LABELS[cell.diff]
                  const ariaText = [
                    role.label,
                    col.label,
                    t(...meta.label),
                    diffLabel && t(...diffLabel),
                    DECISION_LABELS[cell.decisionAxis] && t(...DECISION_LABELS[cell.decisionAxis]),
                    VERIFICATION_LABELS[cell.verificationAxis] && t(...VERIFICATION_LABELS[cell.verificationAxis]),
                  ].filter(Boolean).join(' · ')
                  return (
                    <td key={key} className="krm-td">
                      <button
                        type="button"
                        className="krm-cell"
                        data-access={cell.access}
                        data-diff={cell.diff !== 'same' ? cell.diff : undefined}
                        data-verify={cell.verificationAxis}
                        aria-pressed={isSelected}
                        aria-label={ariaText}
                        onClick={() => setSelectedKey(isSelected ? null : key)}
                      >
                        <Icon size={15} weight={cell.access === 'allow' ? 'fill' : 'bold'} aria-hidden="true" />
                        <span className="krm-cell-label">{t(...meta.label)}</span>
                        <span className="krm-cell-dots" aria-hidden="true">
                          {cell.diff !== 'same' && <i className="krm-dot-diff" data-diff={cell.diff} />}
                          <i className="krm-dot-verify" data-verify={cell.verificationAxis} />
                        </span>
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {activeCell && activeRole && activeCol && (
        <div className="kvr-drawer" role="region" aria-label={t('规则详情', 'Rule details')}>
          <header className="kvr-drawer-head">
            <div className="kvr-drawer-title">
              <strong>{activeRole.label} · {activeCol.label}</strong>
              <code>{activeCell.rulePath}</code>
              {DIFF_LABELS[activeCell.diff] && (
                <span className="kvr-pill" data-diff={activeCell.diff}>{t(...DIFF_LABELS[activeCell.diff])}</span>
              )}
            </div>
            <button type="button" className="kvr-close" aria-label={t('关闭详情', 'Close details')} onClick={() => setSelectedKey(null)}>
              <X size={14} aria-hidden="true" />
            </button>
          </header>
          <div className="kvr-axes">
            <span className="kvr-axis" data-axis="decision" data-val={activeCell.decisionAxis}>
              <small>{t('决定轴', 'Decision')}</small>
              <b>{DECISION_LABELS[activeCell.decisionAxis] ? t(...DECISION_LABELS[activeCell.decisionAxis]) : activeCell.decisionAxis}</b>
            </span>
            <span className="kvr-axis" data-axis="verify" data-val={activeCell.verificationAxis}>
              <small>{t('核验轴', 'Verification')}</small>
              <b>{VERIFICATION_LABELS[activeCell.verificationAxis] ? t(...VERIFICATION_LABELS[activeCell.verificationAxis]) : activeCell.verificationAxis}</b>
            </span>
          </div>
          {activeCell.dslSnippet && <pre className="kvr-snippet"><code>{activeCell.dslSnippet}</code></pre>}
          {activeCell.sourceQuotes?.length > 0 && (
            <div className="kvr-quotes">
              <small>{t('原话 / 实答依据', 'Source quotes')}</small>
              {activeCell.sourceQuotes.map((q, i) => <blockquote key={i}>{q}</blockquote>)}
            </div>
          )}
          {onRule && activeCell.group && activeCell.opId && activeCell.diff !== 'removed' && (
            <button type="button" className="kw-detail-link" onClick={() => onRule({ group: activeCell.group, id: activeCell.opId })}>
              {t('在可执行契约中查看', 'Open in Executable contract')}<ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
