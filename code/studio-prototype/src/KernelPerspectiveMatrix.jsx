import React from 'react'
import { ArrowRight, CheckCircle, Eye, EyeSlash, Prohibit, Question } from '@phosphor-icons/react'
import { diffPerspectives } from './kernel-perspective.mjs'
import './kernel-perspective.css'

const STATUS_BADGE = {
  readable: { Icon: Eye, label: ['可见', 'Visible'] },
  'not-returned': { Icon: EyeSlash, label: ['未读回', 'Not returned'] },
  refused: { Icon: Prohibit, label: ['拒绝读取', 'Refused'] },
  untested: { Icon: Question, label: ['未测', 'Untested'] },
  unmeasured: { Icon: Question, label: ['未测', 'Unmeasured'] },
}

function formatTime(iso, t) {
  if (!iso) return ''
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat(t('zh-CN', 'en-US'), {
    hour: 'numeric', minute: '2-digit', second: '2-digit',
  }).format(date)
}

function snippetFields(fields) {
  if (!fields || typeof fields !== 'object') return []
  return Object.entries(fields)
    .filter(([k, v]) => !k.startsWith('_') && v != null && v !== '')
    .slice(0, 3)
    .map(([k, v]) => [k, typeof v === 'string' && v.length > 42 ? v.slice(0, 42) + '…' : String(v)])
}

export function KernelPerspectiveMatrix({ baseline, latest, onNavigateRule, t }) {
  const active = latest ?? baseline
  if (!active?.actors?.length) return null
  const deltas = baseline && latest ? diffPerspectives(baseline, latest) : new Map()

  return (
    <section className="kpm-wrap" aria-label={t('多身份视角矩阵', 'Multi-identity perspective matrix')}>
      <header className="kpm-head">
        <div>
          <strong>{t(`记录 #${active.recordId} 多身份视角`, `Record #${active.recordId} perspectives`)}</strong>
          {Number.isSafeInteger(active.version) && <span className="kpm-meta-chip">V{active.version}</span>}
          {Number.isSafeInteger(active.rev) && <span className="kpm-meta-chip">rev {active.rev}</span>}
        </div>
        <div className="kpm-times">
          {baseline && <span>{t('起点', 'Baseline')} <time dateTime={baseline.capturedAt}>{formatTime(baseline.capturedAt, t)}</time></span>}
          {latest && <span>{t('再次核对', 'Follow-up')} <time dateTime={latest.capturedAt}>{formatTime(latest.capturedAt, t)}</time></span>}
        </div>
      </header>
      <div className="kpm-grid">
        {active.actors.map((actor) => {
          const badge = STATUS_BADGE[actor.status] ?? STATUS_BADGE.untested
          const Icon = badge.Icon
          const delta = deltas.get(actor.id)
          const preview = actor.visible ? snippetFields(actor.fields) : []
          return (
            <article
              key={actor.id}
              className="kpm-card"
              data-status={actor.status}
              data-outsider={actor.isOutsider || undefined}
              data-changed={!!delta || undefined}
            >
              <header className="kpm-card-head">
                <div>
                  <strong>{actor.label}</strong>
                  {actor.roleLabel && <small>{actor.roleLabel}</small>}
                </div>
                <span className="kpm-badge" data-status={actor.status}>
                  <Icon size={13} aria-hidden="true" />
                  {t(...badge.label)}
                </span>
              </header>

              {delta?.visibilityChanged && (
                <div className="kpm-diff">
                  {t(...(STATUS_BADGE[delta.beforeStatus]?.label ?? ['未测', 'Untested']))}
                  <ArrowRight size={12} aria-hidden="true" />
                  <b>{t(...(STATUS_BADGE[delta.afterStatus]?.label ?? ['未测', 'Untested']))}</b>
                </div>
              )}

              {actor.untested && actor.isOutsider && (
                <p className="kpm-note">{t('契约未声明群体外角色，需另行验证准入边界。', 'No non-member role declared; admission boundary remains untested.')}</p>
              )}

              {preview.length > 0 && (
                <dl className="kpm-fields">
                  {preview.map(([k, v]) => (
                    <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                  ))}
                </dl>
              )}

              {(actor.allowedActions.length > 0 || actor.deniedActions.length > 0) && (
                <div className="kpm-actions">
                  {actor.allowedActions.map((act) => (
                    <span key={`allow-${act.command}`} className="kpm-chip" data-kind="allow">
                      <CheckCircle size={12} weight="fill" aria-hidden="true" />
                      {act.label}
                    </span>
                  ))}
                  {actor.deniedActions.map((act) => {
                    const [group, id] = (act.rulePath || '').split('.')
                    const clickable = onNavigateRule && group && id
                    return clickable ? (
                      <button
                        key={`deny-${act.command}`}
                        type="button"
                        className="kpm-chip"
                        data-kind="deny"
                        title={act.reason || undefined}
                        onClick={() => onNavigateRule({ group, id })}
                      >
                        <Prohibit size={12} aria-hidden="true" />
                        {act.label}{act.reason ? ` (${act.reason})` : ''}
                      </button>
                    ) : (
                      <span key={`deny-${act.command}`} className="kpm-chip" data-kind="deny" title={act.reason || undefined}>
                        <Prohibit size={12} aria-hidden="true" />
                        {act.label}{act.reason ? ` (${act.reason})` : ''}
                      </span>
                    )
                  })}
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
