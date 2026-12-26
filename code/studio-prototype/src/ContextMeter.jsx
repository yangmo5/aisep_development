import React, { useEffect, useRef, useState } from 'react'
import { Broom, Cpu, Lightning } from '@phosphor-icons/react'
import {
  formatContextWindow,
  formatTokenCount,
  normalizeContextUsage,
  resolveHarnessMeta,
  resolveModelMeta,
} from './provider-catalog.mjs'
import './context-meter.css'

const RING_RADIUS = 7
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function ringTone(pct) {
  if (pct >= 90) return 'danger'
  if (pct >= 75) return 'warning'
  return 'normal'
}

export function ContextMeter({
  contextUsage = null,
  kernel = null,
  turns = [],
  providers = null,
  modelId,
  harnessId,
  canCompact = false,
  compacting = false,
  onCompact,
  onOpenSettings,
  t,
  en = false,
}) {
  const [open, setOpen] = useState(false)
  const [popStyle, setPopStyle] = useState(null)
  const wrapRef = useRef(null)

  const model = resolveModelMeta(providers, modelId || contextUsage?.modelId)
  const harness = resolveHarnessMeta(providers, harnessId || contextUsage?.harnessId)
  const usage = normalizeContextUsage(contextUsage, {
    kernel,
    turns,
    modelId: model?.id,
    harnessId: harness?.id,
    contextWindow: model?.contextWindow || 256000,
  })
  const pct = usage.pct
  const displayPct = pct < 10 && pct > 0 && !Number.isInteger(pct) ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`
  const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, pct)) / 100)
  const tone = ringTone(pct)
  const stackedTotal = Math.max(usage.contextWindow, usage.usedTokens, 1)

  useEffect(() => {
    if (!open) return
    const syncPosition = () => {
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      const vw = window.innerWidth
      const vh = window.innerHeight
      const width = Math.min(316, Math.max(240, vw - 24))
      const left = Math.max(12, Math.min(rect.left, vw - width - 12))
      const bottom = Math.max(12, vh - rect.top + 10)
      const maxHeight = Math.max(200, rect.top - 24)
      setPopStyle({ position: 'fixed', left: `${left}px`, bottom: `${bottom}px`, width: `${width}px`, maxHeight: `${maxHeight}px`, overflowY: 'auto' })
    }
    syncPosition()
    const handleOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('resize', syncPosition)
    window.addEventListener('scroll', syncPosition, true)
    document.addEventListener('pointerdown', handleOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      window.removeEventListener('resize', syncPosition)
      window.removeEventListener('scroll', syncPosition, true)
      document.removeEventListener('pointerdown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const modelLabel = en ? (model?.labelEn || model?.label) : (model?.label || model?.id)
  const harnessLabel = en ? (harness?.labelEn || harness?.label) : (harness?.label || harness?.id)

  return (
    <div className="ctx-meter" ref={wrapRef}>
      <button
        type="button"
        className="ctx-trigger"
        data-testid="context-meter-trigger"
        data-tone={tone}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t(
          `上下文窗口已用 ${displayPct}（${formatTokenCount(usage.usedTokens)} / ${formatContextWindow(usage.contextWindow)}）`,
          `Context window ${displayPct} used (${formatTokenCount(usage.usedTokens)} / ${formatContextWindow(usage.contextWindow)})`,
        )}
        title={t('查看上下文窗口占用', 'Inspect context window usage')}
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg className="ctx-ring" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle
            className="ctx-ring-track"
            cx="9"
            cy="9"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="2.1"
          />
          <circle
            className="ctx-ring-fill"
            cx="9"
            cy="9"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="2.1"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={offset}
            strokeLinecap="round"
            transform="rotate(-90 9 9)"
          />
        </svg>
        <span className="ctx-pct">{displayPct}</span>
      </button>

      {open && (
        <div
          className="ctx-popover"
          style={popStyle || undefined}
          role="dialog"
          aria-label={t('上下文窗口明细', 'Context window details')}
          data-testid="context-meter-popover"
        >
          <div className="ctx-head">
            <div className="ctx-head-top">
              <strong>
                {t('上下文窗口', 'Context window')}
                {model?.nativeContextWindow > usage.contextWindow && (
                  <small style={{ fontWeight: 400, opacity: 0.72, marginLeft: 6 }}>
                    {t(`原生 ${formatContextWindow(model.nativeContextWindow)}`, `Native ${formatContextWindow(model.nativeContextWindow)}`)}
                  </small>
                )}
              </strong>
              <span className="ctx-totals">
                {formatTokenCount(usage.usedTokens)} / {formatContextWindow(usage.contextWindow).toLowerCase()}
              </span>
            </div>
            <div className="ctx-head-meta">
              <span className="ctx-meta-chip">
                <Cpu size={11} aria-hidden="true" />
                {modelLabel}
              </span>
              <span className="ctx-meta-chip is-harness">
                <Lightning size={11} aria-hidden="true" />
                {harnessLabel}
              </span>
              <span className="ctx-source">
                {usage.source === 'measured' ? t('实测', 'Measured') : t('估算', 'Estimated')}
              </span>
            </div>
          </div>

          <div className="ctx-stack" aria-hidden="true">
            {usage.buckets.map((bucket) => {
              const widthPct = bucket.tokens > 0 ? Math.max(1.2, (bucket.tokens / stackedTotal) * 100) : 0
              return widthPct > 0 ? (
                <span
                  key={bucket.id}
                  style={{ width: `${widthPct}%`, backgroundColor: bucket.color }}
                  title={`${en ? bucket.labelEn : bucket.labelZh}: ${formatTokenCount(bucket.tokens)}`}
                />
              ) : null
            })}
          </div>

          <ul className="ctx-buckets">
            {usage.buckets.map((bucket) => {
              const bucketPct = usage.contextWindow > 0
                ? (bucket.tokens / usage.contextWindow) * 100
                : 0
              return (
                <li key={bucket.id} className="ctx-bucket-row" data-bucket={bucket.id}>
                  <i className="ctx-dot" style={{ backgroundColor: bucket.color }} aria-hidden="true" />
                  <span className="ctx-bucket-label">{en ? bucket.labelEn : bucket.labelZh}</span>
                  <span className="ctx-bucket-val">{formatTokenCount(bucket.tokens)}</span>
                  <span className="ctx-bucket-pct">{bucketPct >= 0.1 ? `${bucketPct.toFixed(1)}%` : '0%'}</span>
                </li>
              )
            })}
          </ul>

          {(usage.cachedTokens > 0 || usage.compactedTurns > 0) && (
            <div className="ctx-extra">
              {usage.cachedTokens > 0 && (
                <span>
                  {t('缓存命中', 'Cached')}: <b>{formatTokenCount(usage.cachedTokens)}</b>
                </span>
              )}
              {usage.compactedTurns > 0 && (
                <span>
                  {t(`已整理 ${usage.compactedTurns} 轮`, `${usage.compactedTurns} compacted`)}
                </span>
              )}
            </div>
          )}

          <div className="ctx-foot">
            <button
              type="button"
              className="ctx-compact-btn"
              data-testid="context-compact-btn"
              disabled={!canCompact || compacting}
              onClick={async () => {
                if (!onCompact) return
                await onCompact()
              }}
            >
              <Broom size={13} aria-hidden="true" />
              {compacting
                ? t('正在整理…', 'Compacting…')
                : t('整理压缩历史上下文', 'Compact history context')}
            </button>
            {onOpenSettings && (
              <button
                type="button"
                className="ctx-link-btn"
                onClick={() => {
                  setOpen(false)
                  onOpenSettings('models')
                }}
              >
                {t('切换引擎', 'Models')}
              </button>
            )}
          </div>
          <p className="ctx-note">
            {t(
              '整理历史不会改动任何已确认的业务契约或试用记录。',
              'Compacting history never alters confirmed business contracts or trial records.',
            )}
          </p>
        </div>
      )}
    </div>
  )
}
