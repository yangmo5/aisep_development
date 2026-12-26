import React, { useEffect, useState } from 'react'
import {
  Check,
  GearSix,
  Info,
  NotePencil,
  Pause,
  ShieldCheck,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { LANE_LABELS } from './kernel-swimlane.mjs'
import './kernel-plan.css'

const STRATEGY_TAGS = {
  'grill-me': ['自动启用 Grill-Me', 'Auto Grill-Me'],
  plan: ['自动启用 Plan', 'Auto Plan'],
  boost: ['自动启用 Boost', 'Auto Boost'],
}

export function KernelPlanCard({
  pendingPlan,
  busy,
  autoContinue = false,
  countdownSec = 5,
  onOpenSettings,
  onApprove,
  onDiscard,
  t,
}) {
  const safeCountdown = [5, 10, 15].includes(Number(countdownSec)) ? Number(countdownSec) : 5
  const [noteOpen, setNoteOpen] = useState(false)
  const [note, setNote] = useState('')
  const [paused, setPaused] = useState(false)
  const [countdown, setCountdown] = useState(safeCountdown)

  const planId = pendingPlan?.planId
  const proposal = pendingPlan?.proposal ?? pendingPlan ?? {}
  const lane = proposal.lane || pendingPlan?.lane
  const modules = Array.isArray(proposal.modules) ? proposal.modules : []
  const risks = Array.isArray(proposal.risks) ? proposal.risks : []
  const steps = Array.isArray(proposal.steps) ? proposal.steps : []
  const strategyReasons = [
    ...(Array.isArray(pendingPlan?.strategyReasons) ? pendingPlan.strategyReasons : []),
    ...(Array.isArray(proposal?.strategyReasons) ? proposal.strategyReasons : []),
  ].filter((item, idx, arr) => typeof item === 'string' && item.trim() && arr.indexOf(item) === idx)
  const activeStrategies = [
    ...(Array.isArray(pendingPlan?.activeStrategies) ? pendingPlan.activeStrategies : []),
    ...(Array.isArray(proposal?.activeStrategies) ? proposal.activeStrategies : []),
  ].filter((id, idx, arr) => Object.hasOwn(STRATEGY_TAGS, id) && arr.indexOf(id) === idx)

  useEffect(() => {
    setPaused(false)
    setCountdown(safeCountdown)
    setNoteOpen(false)
    setNote('')
  }, [planId, safeCountdown, autoContinue])

  const counting = autoContinue === true && !paused && !noteOpen && !busy && !!planId

  useEffect(() => {
    if (!counting) return
    if (countdown <= 0) {
      setPaused(true)
      onApprove?.(planId, note)
      return
    }
    const id = setTimeout(() => setCountdown((c) => c - 1), 1000)
    return () => clearTimeout(id)
  }, [counting, countdown, planId, note, onApprove])

  if (!pendingPlan || !planId) return null

  function handleApprove(withNote = false) {
    setPaused(true)
    onApprove?.(planId, withNote ? note : '')
  }

  function handleDiscard() {
    setPaused(true)
    onDiscard?.(planId)
  }

  const progressPct = Math.max(0, Math.min(100, (countdown / safeCountdown) * 100))

  return (
    <section
      className="kpc-card"
      aria-label={t('执行方案确认', 'Execution plan confirmation')}
      data-testid="kernel-plan-card"
    >
      <header className="kpc-head">
        <div className="kpc-head-main">
          <span className="kpc-badge">{t('方案待确认', 'Plan awaiting approval')}</span>
          {activeStrategies.map((id) => (
            <span key={id} className="kpc-strategy-chip" data-strategy={id}>
              {t(...STRATEGY_TAGS[id])}
            </span>
          ))}
          {lane && Object.hasOwn(LANE_LABELS, lane) && (
            <span className="kpc-lane">{t(...LANE_LABELS[lane])}</span>
          )}
        </div>
        <h3>{proposal.title || t('待确认修改方案', 'Proposed execution plan')}</h3>
        {proposal.summary && <p className="kpc-summary">{proposal.summary}</p>}
      </header>

      {strategyReasons.length > 0 && (
        <div className="kpc-reasons" data-testid="plan-strategy-reasons">
          <div className="kpc-reasons-head">
            <Info size={13} weight="fill" aria-hidden="true" />
            <span>{t('协调者自动暂停确认的依据', 'Why approval was requested')}</span>
          </div>
          <ul>
            {strategyReasons.map((reason, idx) => (
              <li key={idx}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      {modules.length > 0 && (
        <div className="kpc-section">
          <h4>{t('模块改动与保留规则', 'Module changes & preserved rules')}</h4>
          <ul className="kpc-modules">
            {modules.map((mod, idx) => (
              <li key={mod.id ?? mod.name ?? idx} className="kpc-module">
                <strong>{mod.label || mod.name || mod.id}</strong>
                {Array.isArray(mod.changes) && mod.changes.length > 0 && (
                  <div className="kpc-mod-list" data-kind="change">
                    <small>{t('计划调整', 'Changes')}</small>
                    {mod.changes.map((c, i) => <span key={i}>{typeof c === 'string' ? c : c?.summary || JSON.stringify(c)}</span>)}
                  </div>
                )}
                {Array.isArray(mod.preserved) && mod.preserved.length > 0 && (
                  <div className="kpc-mod-list" data-kind="preserve">
                    <small><ShieldCheck size={13} aria-hidden="true" />{t('保持不变', 'Preserved')}</small>
                    {mod.preserved.map((p, i) => <span key={i}>{typeof p === 'string' ? p : p?.summary || JSON.stringify(p)}</span>)}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {steps.length > 0 && (
        <div className="kpc-section">
          <h4>{t('执行步骤', 'Execution steps')}</h4>
          <ol className="kpc-steps">
            {steps.map((step, i) => (
              <li key={i}>{typeof step === 'string' ? step : step?.label || step?.summary || JSON.stringify(step)}</li>
            ))}
          </ol>
        </div>
      )}

      {risks.length > 0 && (
        <div className="kpc-section kpc-risks">
          <h4><WarningCircle size={14} aria-hidden="true" />{t('留意事项', 'Risks to note')}</h4>
          <ul>
            {risks.map((risk, i) => (
              <li key={i}>{typeof risk === 'string' ? risk : risk?.summary || JSON.stringify(risk)}</li>
            ))}
          </ul>
        </div>
      )}

      {noteOpen && (
        <div className="kpc-note-box">
          <label htmlFor={`kpc-note-${planId}`}>{t('补充要求（将随确认一并执行）', 'Additional note (sent with approval)')}</label>
          <textarea
            id={`kpc-note-${planId}`}
            rows={2}
            disabled={busy}
            value={note}
            placeholder={t('例如：保持原有历史记录可见规则不变…', 'e.g. Keep existing visibility rules intact…')}
            onChange={(e) => {
              if (!paused) setPaused(true)
              setNote(e.target.value)
            }}
          />
        </div>
      )}

      {autoContinue && !paused && !noteOpen && (
        <div className="kpc-countdown-bar" role="status" data-testid="plan-countdown-bar">
          <div className="kpc-countdown-track" aria-hidden="true">
            <div className="kpc-countdown-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="kpc-countdown-meta">
            <span>{t(`${countdown} 秒后自动继续执行`, `Auto-continuing in ${countdown}s`)}</span>
            <button
              type="button"
              className="kpc-pause-btn"
              data-testid="plan-countdown-pause"
              onClick={() => setPaused(true)}
            >
              <Pause size={12} weight="fill" aria-hidden="true" />
              {t('暂停', 'Pause')}
            </button>
          </div>
        </div>
      )}

      <footer className="kpc-actions">
        <div className="kpc-primary-actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            data-testid="plan-approve"
            onClick={() => handleApprove(noteOpen && !!note.trim())}
          >
            <Check size={15} weight="bold" />
            {noteOpen && note.trim()
              ? t('补充要求并执行', 'Approve with note')
              : t('确认并执行', 'Confirm & run')}
          </button>
          <button
            type="button"
            className="outline"
            disabled={busy}
            aria-expanded={noteOpen}
            data-testid="plan-note-toggle"
            onClick={() => {
              setPaused(true)
              setNoteOpen((open) => !open)
            }}
          >
            <NotePencil size={15} />
            {t('补充要求并执行', 'Add note')}
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy}
            data-testid="plan-discard"
            onClick={handleDiscard}
          >
            <Trash size={15} />
            {t('放弃方案', 'Discard')}
          </button>
        </div>

        {onOpenSettings && !autoContinue && (
          <button
            type="button"
            className="kpc-settings-link"
            data-testid="plan-open-settings"
            onClick={() => onOpenSettings('execution')}
          >
            <GearSix size={13} aria-hidden="true" />
            {t('在设置中开启自动倒计时', 'Enable auto-run in Settings')}
          </button>
        )}
        {autoContinue && paused && !noteOpen && (
          <span className="kpc-paused-label" data-testid="plan-countdown-paused">
            {t('已暂停自动执行', 'Auto-run paused')}
          </span>
        )}
      </footer>
    </section>
  )
}
