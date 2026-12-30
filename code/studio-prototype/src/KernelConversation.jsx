import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowCounterClockwise,
  ArrowRight,
  ArrowUp,
  Brain,
  CaretDown,
  CaretUp,
  ChatsCircle,
  Check,
  CheckCircle,
  Circle,
  Crosshair,
  FileText,
  Paperclip,
  Selection,
  SquaresFour,
  X,
  WarningCircle,
  ArrowsClockwise,
} from '@phosphor-icons/react'
import { Brand, IconButton } from './ui.jsx'
import { ContextMeter } from './ContextMeter.jsx'
import {
  FALLBACK_PROVIDERS,
  formatContextWindow,
  formatTokenCount,
  isModelSelectable,
  resolveModelMeta,
} from './provider-catalog.mjs'
import { currentCard, answerBody, failedCardAnswers, isGenerationFailure, isQuestionOptional, issue } from './kernel-client.mjs'
import { replyForTurn } from './kernel-conversation-reply.mjs'
import { answerValues, questionState, sameReplies, viewFailure } from './kernel-resume.mjs'
import { renderWorkspaceSummary } from './kernel-summary.mjs'
import { KernelPlanCard } from './KernelPlanCard.jsx'
import { KernelProjectUnderstanding } from './KernelProjectUnderstanding.jsx'
import { KernelUnderstandingPill } from './KernelUnderstandingPill.jsx'
import {
  recordLabel,
  releaseKernelSummary,
} from '../../shared/studio/kernel-understanding.js'
import {
  phaseLabel,
  turnDuration,
  workTime,
  turnSummary,
  messagePresentation,
} from '../../shared/conversation-content.js'

// The conversation keeps the existing business-language progress labels.
const conversationPhase = (key) => {
  if (key === 'productDraft') return 'intake'
  if (key === 'productReview') return 'advice'
  return key
}

function Activity({ turn, locale, t }) {
  const elapsed = turnDuration(turn)
  const workSteps = turn.workSteps?.map(({ key }) => ({ key: conversationPhase(key) }))
  const lines = turnSummary({ ...turn, workSteps }, locale)
  if (!lines.length) return null
  return (
    <details className="turn-trace">
      <summary>
        {t('处理过程', 'Activity')}
        {elapsed != null && ` · ${workTime(elapsed, locale)}`}
      </summary>
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </details>
  )
}
function Pending({ flight, steps, locale, developer = true, onCancel, media, onZoom, t }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const currentStep = steps.at(-1)?.key || (flight.actionKind === 'revokeDefault' ? 'rules' : flight.actionKind === 'approvePlan' ? 'plan' : 'submitting')
  const liveLabel = flight.waitPaused
    ? t('服务器可能仍在处理，完成后会显示结果。', 'The server may still be working; the result will appear when it finishes.')
    : flight.serverStatus === 'unknown'
    ? flight.localClosed
      ? t('服务已结束本轮本地处理，可确认停止后继续。草稿已保留。', 'The service ended local processing. Confirm stop to continue; your draft is saved.')
      : t('本轮状态尚未确认，正在核对。草稿已保留。', 'This request is unconfirmed. Checking its status; your draft is saved.')
    : flight.serverStatus === 'stop_requested'
      ? t('已请求停止，正在等待服务器确认。', 'Stop requested. Waiting for the server to confirm.')
      : phaseLabel(conversationPhase(currentStep), locale)
  return (
    <div className="turn k-running">
      {(flight.text || media?.screenshots?.length > 0 || media?.quote) && (
        <Bubble
          text={media?.displayText ?? flight.text}
          quote={media?.quote}
          uiElement={media?.uiElement}
          uiThumb={media?.uiThumb}
          screenshots={media?.screenshots}
          onZoom={onZoom}
          t={t}
        />
      )}
      <div className="k-pending-head">
        <div className="by">
          <Brand size={21} />
          <b>AISEP</b>
          <small>{workTime(Math.max(0, now - flight.startedAt), locale, true)}</small>
        </div>
        {onCancel && !flight.waitPaused && (
          <button
            type="button"
            className="k-cancel-wait"
            data-testid="kernel-cancel-wait"
            onClick={onCancel}
            disabled={flight.serverStatus === 'stop_requested'}
          >
            <X size={12} aria-hidden="true" />
            {flight.actionKind ? t('暂停等待', 'Pause waiting') : flight.stopRequested && flight.serverStatus === 'unknown'
              ? t('重新请求停止', 'Request stop again') : t('停止生成', 'Stop generating')}
          </button>
        )}
      </div>
      <p role="status">
        {liveLabel}
      </p>
      {steps.length > 1 && (
        <details className="turn-trace">
          <summary>{developer ? t('阶段记录', 'Recorded steps') : t(`查看进展（${steps.length} 步）`, `View progress (${steps.length} steps)`)}</summary>
          {steps.slice(0, -1).map((s, i) => (
            <p key={i}>{phaseLabel(conversationPhase(s.key), locale).replace(/^正在/u, '')}</p>
          ))}
        </details>
      )}
    </div>
  )
}
function CaptureLightbox({ shot, close, t }) {
  const ref = useRef()
  useEffect(() => {
    const el = ref.current
    if (!shot || !el) return
    el.showModal()
    return () => {
      if (el.open) el.close()
    }
  }, [shot])
  if (!shot) return null
  return (
    <dialog
      ref={ref}
      className="capture-lightbox"
      aria-label={shot.label || t('截图预览', 'Screenshot preview')}
      onCancel={(e) => { e.preventDefault(); close() }}
      onClick={(e) => { if (e.target === ref.current) close() }}
    >
      <div className="capture-lightbox-in">
        <header>
          <b>{shot.label || t('原型截图', 'Prototype screenshot')}</b>
          <IconButton as={X} size={18} label={t('关闭预览', 'Close preview')} onClick={close} />
        </header>
        <div className="capture-lightbox-body">
          <img src={shot.dataUrl} alt={shot.label || t('原型截图', 'Prototype screenshot')} />
        </div>
      </div>
    </dialog>
  )
}

function formatAttachmentSize(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function attachmentExtBadge(name = '', mime = '') {
  const ext = String(name).split('.').pop()?.toLowerCase() || ''
  if (ext && ext.length <= 5 && ext !== name.toLowerCase()) return ext.toUpperCase()
  if (String(mime).startsWith('image/')) return 'IMG'
  if (mime === 'application/pdf') return 'PDF'
  return 'FILE'
}

function isImageAttachment(att) {
  if (!att) return false
  if (att.kind === 'image' || att.category === 'image') return true
  if (String(att.mime || '').startsWith('image/')) return true
  return /\.(png|jpe?g|webp|gif)$/i.test(String(att.name || ''))
}

function resolveAttachmentImageSrc(att, projectId) {
  if (att?.dataUrl) return att.dataUrl
  if (projectId && att?.id) {
    return `/api/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(att.id)}`
  }
  return ''
}

function Bubble({ text, t, quote, uiElement, uiThumb, screenshots, attachments, projectId, onZoom }) {
  const [open, toggle] = useState(false)
  const { collapsed, full, preview } = messagePresentation(text || '', 230)
  const merged = Array.isArray(screenshots) && screenshots.length > 0
    ? screenshots
    : Array.isArray(attachments) ? attachments : []
  const imageItems = merged.filter((item) => isImageAttachment(item) && resolveAttachmentImageSrc(item, projectId))
  const docItems = merged.filter((item) => !isImageAttachment(item))
  return (
    <div className="bubble">
      {quote && (
        <small className={uiElement ? 'bubble-ref is-ui' : 'bubble-ref'} title={uiElement?.cssPath || undefined}>
          {uiThumb && (
            <button
              type="button"
              className="bubble-ref-thumb"
              onClick={() => onZoom?.({ dataUrl: uiThumb, label: quote })}
              aria-label={t('放大元素截图', 'Zoom element preview')}
            >
              <img src={uiThumb} alt="" />
            </button>
          )}
          {uiElement && !uiThumb ? <Crosshair size={13} /> : !uiThumb ? <Selection size={13} /> : null}
          <span>{quote}</span>
        </small>
      )}
      {(imageItems.length > 0 || docItems.length > 0) && (
        <div className="bubble-attachments">
          {imageItems.map((shot) => {
            const src = resolveAttachmentImageSrc(shot, projectId)
            return (
              <button
                key={shot.id || shot.name}
                type="button"
                className="bubble-shot"
                onClick={() => onZoom?.({ ...shot, dataUrl: src, label: shot.label || shot.name })}
                title={shot.label || shot.name}
                aria-label={shot.label || shot.name || t('查看图片', 'View image')}
              >
                <img src={src} alt={shot.label || shot.name || t('图片附件', 'Image attachment')} />
              </button>
            )
          })}
          {docItems.map((doc) => (
            <span
              key={doc.id || doc.name}
              className="bubble-doc-chip"
              title={doc.summary || doc.name}
            >
              <FileText size={13} aria-hidden="true" />
              <span className="bubble-doc-name">{doc.name || doc.label || t('文档附件', 'Document')}</span>
              <span className="bubble-doc-ext">{attachmentExtBadge(doc.name, doc.mime)}</span>
            </span>
          ))}
        </div>
      )}
      {text && (open ? full : preview)}
      {collapsed && (
        <button type="button" className="k-text-toggle" onClick={() => toggle(!open)}>
          {open ? t('收起', 'Collapse') : t('展开原话', 'Show more')}
        </button>
      )}
    </div>
  )
}
const STRATEGY_SHAPE_LABELS = {
  direct: ['直达', 'Direct'],
  'single-hop': ['单跳复用', 'Single-hop'],
  'clarify-gate': ['澄清闸门', 'Clarify gate'],
  'plan-gate': ['方案确认', 'Plan gate'],
  'dynamic-dag': ['动态编排', 'Dynamic DAG'],
}

const STRATEGY_BADGE_LABELS = {
  'grill-me': ['自动启用 Grill-Me', 'Auto Grill-Me'],
  plan: ['自动启用 Plan', 'Auto Plan'],
  boost: ['自动启用 Boost', 'Auto Boost'],
}

function StrategyHint({ turn, t }) {
  const decision = turn?.result?.strategyDecision ?? turn?.strategyDecision
  if (!decision || typeof decision !== 'object') return null
  const shape = decision.shape
  const active = Array.isArray(decision.activeStrategies)
    ? decision.activeStrategies.filter((id) => Object.hasOwn(STRATEGY_BADGE_LABELS, id))
    : []
  const reason = Array.isArray(decision.reasons) ? decision.reasons.find((r) => typeof r === 'string' && r.trim()) : ''
  if (!Object.hasOwn(STRATEGY_SHAPE_LABELS, shape) && !active.length && !reason) return null
  return (
    <div className="k-strategy-hint" data-testid="chat-strategy-hint">
      {Object.hasOwn(STRATEGY_SHAPE_LABELS, shape) && (
        <span className="k-strategy-shape">{t(...STRATEGY_SHAPE_LABELS[shape])}</span>
      )}
      {active.map((id) => (
        <span key={id} className="k-strategy-pill" data-strategy={id}>
          {t(...STRATEGY_BADGE_LABELS[id])}
        </span>
      ))}
      {reason && <span className="k-strategy-reason">{reason}</span>}
    </div>
  )
}

function resolveTurnThinking(turn, t) {
  const raw = turn?.result?.thinking
  if (raw && typeof raw === 'object' && (raw.text || raw.summary)) {
    return {
      kind: raw.kind === 'reasoning' ? 'reasoning' : 'structured',
      summary: typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim()
        : t('协调者推演完成', 'Thought process'),
      text: typeof raw.text === 'string' ? raw.text.trim() : '',
      tokens: Number.isFinite(Number(raw.tokens)) && Number(raw.tokens) > 0 ? Math.round(Number(raw.tokens)) : null,
      durationMs: Number.isFinite(Number(raw.durationMs)) && Number(raw.durationMs) > 0 ? Math.round(Number(raw.durationMs)) : null,
    }
  }
  const decision = turn?.result?.strategyDecision ?? turn?.strategyDecision
  if (decision && typeof decision === 'object') {
    const reasons = Array.isArray(decision.reasons)
      ? decision.reasons.filter((r) => typeof r === 'string' && r.trim())
      : []
    const active = Array.isArray(decision.activeStrategies) ? decision.activeStrategies : []
    const lines = []
    if (decision.shape) lines.push(`${t('执行形态', 'Shape')}: ${decision.shape}`)
    if (active.length) lines.push(`${t('自主策略', 'Strategies')}: ${active.join(', ')}`)
    for (const reason of reasons) lines.push(`- ${reason}`)
    if (lines.length) {
      return {
        kind: 'structured',
        summary: reasons[0] || t('协调者已评估策略与边界', 'Coordinator evaluated strategy'),
        text: lines.join('\n'),
        tokens: null,
        durationMs: null,
      }
    }
  }
  return null
}

function formatDurationHuman(ms, t) {
  if (ms == null) return ''
  if (ms < 1000) return t('< 1 秒', '< 1s')
  const sec = Math.round(ms / 1000)
  return t(`${sec} 秒`, `${sec}s`)
}

function ThoughtCard({ turn, t, developer = false }) {
  const thought = resolveTurnThinking(turn, t)
  if (!thought) return null
  const isReasoning = thought.kind === 'reasoning'
  const devMeta = []
  if (thought.durationMs != null) {
    devMeta.push(thought.durationMs >= 1000 ? `${(thought.durationMs / 1000).toFixed(1)}s` : `${thought.durationMs}ms`)
  }
  if (thought.tokens != null) {
    devMeta.push(`${formatTokenCount(thought.tokens)} tok`)
  }
  const humanDuration = formatDurationHuman(thought.durationMs, t)
  const humanLabel = humanDuration
    ? t(`已思考 ${humanDuration}`, `Thought for ${humanDuration}`)
    : t('思考过程', 'Thought process')
  return (
    <details className="k-thought" data-testid="turn-thinking-card" data-kind={thought.kind}>
      <summary className="k-thought-summary">
        <Brain size={13} weight="regular" className="k-thought-icon" aria-hidden="true" />
        {developer ? (
          <>
            <span className="k-thought-kind">
              {isReasoning ? t('模型思维链', 'Model reasoning') : t('协调者推演', 'Coordinator trace')}
            </span>
            <span className="k-thought-preview">{thought.summary}</span>
            {devMeta.length > 0 && <span className="k-thought-meta">{devMeta.join(' · ')}</span>}
          </>
        ) : (
          <span className="k-thought-human">{humanLabel}</span>
        )}
        <CaretDown size={11} className="k-thought-caret" aria-hidden="true" />
      </summary>
      {(thought.text || thought.summary) && (
        <div className="k-thought-body">{thought.text || thought.summary}</div>
      )}
    </details>
  )
}

function renderInlineEmphasis(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/gu)
  return parts.map((seg, i) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return <strong key={i}>{seg.slice(2, -2)}</strong>
    }
    return seg
  })
}

function formatJsonDiffPayload(raw) {
  const parts = String(raw || '').split(/\s+→\s+/u)
  const formatOne = (chunk) => {
    const trimmed = chunk.trim()
    if (!/^[{\[]/.test(trimmed)) return trimmed
    try { return JSON.stringify(JSON.parse(trimmed), null, 2) } catch { return trimmed }
  }
  return parts.length > 1 ? parts.map(formatOne).join('\n→\n') : formatOne(raw)
}

function renderReplyBulletItem(rawLine, key) {
  const cleaned = rawLine.replace(/^[-•*]\s+/u, '')
  const match = /^([^:：\n]{2,80})[:：]\s*((?:(?:无|none)\s*→\s*)?[{\[][\s\S]{60,})$/iu.exec(cleaned)
  if (!match) return <li key={key}>{renderInlineEmphasis(cleaned)}</li>
  const [, head, payload] = match
  const isZh = /[\p{Script=Han}]/u.test(head)
  return (
    <li key={key}>
      <span>{renderInlineEmphasis(head)}</span>
      <details className="k-reply-json">
        <summary>{isZh ? '查看变更细节' : 'View change details'}</summary>
        <pre>{formatJsonDiffPayload(payload)}</pre>
      </details>
    </li>
  )
}

function ReplyProse({ text }) {
  const blocks = String(text || '').trim().split(/\r?\n\s*\r?\n/u).filter(Boolean)
  if (!blocks.length) return null
  return (
    <div className="reply">
      {blocks.map((block, idx) => {
        const lines = block.split(/\r?\n/u).map((l) => l.trim()).filter(Boolean)
        const bulletLines = lines.filter((l) => /^[-•*]\s+/u.test(l))
        if (bulletLines.length === lines.length && bulletLines.length > 0) {
          return (
            <ul key={idx}>
              {lines.map((l, li) => renderReplyBulletItem(l, li))}
            </ul>
          )
        }
        // Mixed intro line followed by bullet lines inside one block
        const firstBullet = lines.findIndex((l) => /^[-•*]\s+/u.test(l))
        if (firstBullet > 0 && lines.slice(firstBullet).every((l) => /^[-•*]\s+/u.test(l))) {
          return (
            <React.Fragment key={idx}>
              <p>{renderInlineEmphasis(lines.slice(0, firstBullet).join(' '))}</p>
              <ul>
                {lines.slice(firstBullet).map((l, li) => renderReplyBulletItem(l, li))}
              </ul>
            </React.Fragment>
          )
        }
        return <p key={idx}>{renderInlineEmphasis(lines.join('\n'))}</p>
      })}
    </div>
  )
}

function ModelPicker({ providers, selectedModelId, onSelectModel, onOpenSettings, t, en }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)
  const catalog = providers?.models?.length ? providers : FALLBACK_PROVIDERS
  const current = resolveModelMeta(catalog, selectedModelId || catalog.activeModelId)

  useEffect(() => {
    if (!open) return
    const handleOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', handleOutside)
    window.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      window.removeEventListener('keydown', handleKey)
    }
  }, [open])

  const label = en ? (current?.labelEn || current?.label) : (current?.label || current?.id)
  return (
    <div className="k-model-picker" ref={wrapRef}>
      <button
        type="button"
        className="k-model-trigger"
        data-testid="composer-model-picker"
        aria-expanded={open}
        aria-haspopup="listbox"
        title={t('切换模型或查看适配器状态', 'Switch model or inspect provider adapters')}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="k-model-trigger-name">{label}</span>
        <CaretDown size={11} aria-hidden="true" />
      </button>
      {open && (
        <div className="k-model-menu" role="listbox" aria-label={t('选择模型', 'Select model')}>
          <div className="k-model-menu-head">
            <span>{t('模型适配器', 'Model providers')}</span>
            <small>{t('实时状态', 'Status')}</small>
          </div>
          {catalog.models.map((item) => {
            const selectable = isModelSelectable(item)
            const selected = item.id === current?.id
            const statusText = item.status === 'active' || (selected && selectable)
              ? t('已激活', 'Active')
              : item.status === 'ready'
                ? t('已连接', 'Ready')
                : item.status === 'unconfigured'
                  ? t('未配置', 'Unconfigured')
                  : t('待接入', 'Planned')
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`k-model-option${selected ? ' is-selected' : ''}${!selectable ? ' is-planned' : ''}`}
                data-model-id={item.id}
                onClick={() => {
                  setOpen(false)
                  if (selectable) onSelectModel?.(item.id)
                  else onOpenSettings?.('models')
                }}
              >
                <span className="k-model-option-main">
                  <strong>{en ? (item.labelEn || item.label) : item.label}</strong>
                  <small>{formatContextWindow(item.contextWindow)}{item.supportsThinking ? ' · Thinking' : ''}</small>
                </span>
                <span className="k-model-option-right">
                  <em data-status={selected && selectable ? 'active' : item.status}>{statusText}</em>
                  {selected && selectable && <Check size={12} weight="bold" aria-hidden="true" />}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function Turn({ turn, turns, kernel, projectId = null, t, locale, en = false, developer = true, workStyle = 'knowledge', showStrategyHint = false, understandingEntry = null, activeRoleId = null, rawAiDefaults = null, onRevokeDefault = null, busy = false, canUndo = false, onUndoToTurn = null, onLocate, onOpenBlueprint, activeBlueprintKey = null, recentMode = false, media, onZoom, suppressFailureReply = false }) {
  const [confirmingUndo, setConfirmingUndo] = useState(false)
  const prior = turns.find((r) => r.requestId === (turn.intakeRequestId || turn.feedbackRequestId))
  const questions = prior?.result.intake?.questions || prior?.result.clarification?.questions
  const spec = [...(kernel?.history || []), kernel?.current].find(
    (v) => v?.number === turn.reference?.revision,
  )
  const quote = media?.quote || turn.contextReference?.quote || (turn.reference && recordLabel(turn.reference, locale === 'zh-CN', spec?.labels))
  const displayText = media?.displayText ?? turn.text
  const persistedAttachments = Array.isArray(turn.attachments) ? turn.attachments : []
  const replyText = replyForTurn(turn, kernel, t, turns, {
    hasVersionFootnote: Boolean(understandingEntry?.spec),
    developer,
  })
  const isEntryActive = Boolean(activeBlueprintKey && understandingEntry && activeBlueprintKey === understandingEntry.key)
  return (
    <div className={recentMode ? 'turn k-recent-turn' : 'turn'}>
      {(displayText || quote || media?.screenshots?.length > 0 || persistedAttachments.length > 0) && (
        <Bubble
          text={displayText}
          t={t}
          quote={quote}
          uiElement={media?.uiElement}
          uiThumb={media?.uiThumb}
          screenshots={media?.screenshots}
          attachments={persistedAttachments}
          projectId={projectId}
          onZoom={onZoom}
        />
      )}
      {turn.answers && (
        <details className="answer-log">
          <summary>
            {t(`已回答 ${turn.answers.length} 题`, `Answered ${turn.answers.length} ${turn.answers.length === 1 ? 'question' : 'questions'}`)}
          </summary>
          {turn.answers.map((a) => (
            <p key={a.questionId}>
              {questions?.find((q) => q.id === a.questionId)?.text} <b>{a.text}</b>
            </p>
          ))}
        </details>
      )}
      {!suppressFailureReply && !recentMode && <div className="by">
        <Brand size={15} />
        <b>AISEP</b>
        {canUndo && onUndoToTurn && (
          <span className="k-turn-undo-wrap">
            {confirmingUndo ? (
              <>
                <button
                  type="button"
                  className="k-turn-undo-confirm"
                  data-testid="turn-undo-confirm"
                  onClick={() => {
                    setConfirmingUndo(false)
                    onUndoToTurn(turn.requestId)
                  }}
                >
                  {t('确认回退', 'Confirm rollback')}
                </button>
                <button
                  type="button"
                  className="k-turn-undo-cancel"
                  onClick={() => setConfirmingUndo(false)}
                >
                  {t('取消', 'Cancel')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="k-turn-undo-btn"
                data-testid="turn-undo-btn"
                title={t('将对话、规则与原型一起回退到此轮完成时的状态', 'Rollback conversation, rules, and prototype to this turn')}
                onClick={() => setConfirmingUndo(true)}
              >
                <ArrowCounterClockwise size={12} aria-hidden="true" />
                {t('回退到此步', 'Rollback here')}
              </button>
            )}
          </span>
        )}
      </div>}
      {workStyle === 'engineering' && !recentMode && <ThoughtCard turn={turn} t={t} developer={developer} />}
      {!suppressFailureReply && <ReplyProse text={replyText} />}
      {developer && showStrategyHint && !recentMode && <StrategyHint turn={turn} t={t} />}
      {developer && !recentMode && <Activity {...{ turn, locale, t }} />}
      {understandingEntry && (recentMode ? (
        <button
          type="button"
          className={'k-recent-capsule' + (isEntryActive ? ' is-active' : '')}
          data-testid={`recent-pill-${understandingEntry.key}`}
          onClick={() => onOpenBlueprint?.({
            spec: understandingEntry.spec,
            previous: understandingEntry.previous,
            isPreview: understandingEntry.isPreview,
            isHistory: understandingEntry.isHistory,
            requestId: understandingEntry.requestId,
            isCurrent: understandingEntry.isCurrent,
            turnUnderstanding: understandingEntry.turnUnderstanding,
            entryKey: understandingEntry.key,
            testId: understandingEntry.testId,
          })}
        >
          <FileText size={13} aria-hidden="true" />
          <strong>
            {understandingEntry.version != null
              ? t(`项目理解 V${understandingEntry.version}`, `Understanding V${understandingEntry.version}`)
              : t('项目理解 · 讨论中', 'Understanding · Discussing')}
          </strong>
          {understandingEntry.topic && <span>{understandingEntry.topic}</span>}
        </button>
      ) : (
        <KernelUnderstandingPill
          kernel={kernel}
          spec={understandingEntry.spec}
          previous={understandingEntry.previous}
          isPreview={understandingEntry.isPreview}
          isHistory={understandingEntry.isHistory}
          turnEntry={understandingEntry}
          testId={understandingEntry.testId}
          activeRoleId={understandingEntry.isCurrent ? activeRoleId : null}
          aiDefaults={understandingEntry.isCurrent ? rawAiDefaults : undefined}
          onRevokeDefault={understandingEntry.isCurrent ? onRevokeDefault : undefined}
          busy={busy}
          onLocate={onLocate}
          onOpenBlueprint={onOpenBlueprint}
          isBlueprintActive={isEntryActive}
          t={t}
          en={en}
        />
      ))}
      {!recentMode && <div className="k-history-slot" id={'turn-' + turn.requestId} />}
    </div>
  )
}
function PageNotice({ t, resume, error, changed, card }) {
  return (
    <div className="k-page-notice" role="status">
      <strong>{viewFailure(error, t)}</strong>
      <p>{changed
        ? t('内容已修改。提交后会调用模型重新检查规则。', 'Submitting your changes will call the model to recheck the rules.')
        : t('沿用已检查的规则，只调用模型重新生成页面。', 'Keep the checked rules and call the model only to redraw the page.')}</p>
      {card && (
        <details>
          <summary>{t('查看上次提交的回答', 'View submitted answers')}</summary>
          {resume.answers.map(({ questionId, text }) => (
            <p key={questionId}>{card.questions.find((q) => q.id === questionId)?.text || questionId} <b>{text}</b></p>
          ))}
        </details>
      )}
    </div>
  )
}
function Questions({ card, t, save, stored, submit, busy, resume, error }) {
  const state = questionState(card, stored, resume)
  const { index, values, custom } = state
  const q = card.questions[index],
    pick = values[q.id],
    optional = isQuestionOptional(q),
    last = index === card.questions.length - 1
  const answers = answerValues(card, state)
  const body = answerBody(card, answers)
  const matching = sameReplies(resume, body)
  const missingRequired = card.questions.findIndex((item) => !isQuestionOptional(item) && !answers[item.id]?.trim())
  const canSubmit = !busy && missingRequired < 0 && body.answers.length > 0
  const choose = (id) => {
    const nextValues = { ...values }
    if (optional && id !== 'custom' && pick === id) delete nextValues[q.id]
    else nextValues[q.id] = id
    save({ ...state, values: nextValues })
  }
  const clearCurrent = () => {
    const nextValues = { ...values }
    const nextCustom = { ...custom }
    delete nextValues[q.id]
    delete nextCustom[q.id]
    save({ ...state, values: nextValues, custom: nextCustom })
  }
  const move = (n) => save({ ...state, index: n })
  function next() {
    if (!last) return move(index + 1)
    if (!canSubmit) {
      if (missingRequired >= 0) move(missingRequired)
      return
    }
    // A different browser can recover without having a local draft yet.
    if (resume) save(state)
    submit(matching ? { ...resume, resumeView: true } : body)
  }
  function acceptAllRecommended() {
    if (busy) return
    const nextValues = {}
    for (const item of card.questions) {
      const recId = item.recommendation?.optionId || item.options?.[0]?.id
      if (recId) nextValues[item.id] = recId
    }
    const nextState = { ...state, values: nextValues }
    save(nextState)
    const recAnswers = answerValues(card, nextState)
    const recBody = answerBody(card, recAnswers)
    if (recBody.answers.length > 0) {
      submit({ ...recBody, usedRecommendedDefaults: true })
    }
  }
  const hasRecommendedOptions = card.questions.every((item) => Boolean(item.recommendation?.optionId || item.options?.[0]?.id))
  return (
    <section className="questions k-questions" aria-label={t('确认需求', 'Clarification')}>
      {resume && <PageNotice {...{ t, resume, error, card }} changed={!matching} />}
      {card.questions.length > 1 && (
        <div className="progress-label">
          <b>{index + 1} / {card.questions.length}</b>
          <div className="k-question-steps" role="group" aria-label={t('切换问题', 'Switch question')}>
            {card.questions.map((item, i) => {
              const answered = !!answers[item.id]?.trim()
              const stepLabel = t(
                `第 ${i + 1} 题${answered ? '（已答）' : isQuestionOptional(item) ? '（可选）' : ''}`,
                `Question ${i + 1}${answered ? ' (answered)' : isQuestionOptional(item) ? ' (optional)' : ''}`,
              )
              return (
                <button
                  type="button"
                  key={item.id}
                  className="k-question-step"
                  disabled={busy}
                  aria-current={i === index ? 'step' : undefined}
                  aria-label={stepLabel}
                  title={stepLabel}
                  data-progress={i === index ? 'current' : answered ? 'answered' : i < index ? 'reached' : 'next'}
                  onClick={() => move(i)}
                />
              )
            })}
          </div>
        </div>
      )}
      <h3>
        {q.text}
        {optional && <small className="k-optional-badge">{t('可选', 'Optional')}</small>}
      </h3>
      {q.options.map((o) => {
        const advice = q.recommendation?.optionId === o.id && q.recommendation
        // Separate a short leading caption, never alter the submitted answer.
        const parts = /^([^：:\n\d]{2,22})(?:：|:\s+)(.+)$/u.exec(o.text)
        return (
          <button
            key={o.id}
            type="button"
            disabled={busy}
            className="answer"
            aria-pressed={pick === o.id}
            onClick={() => choose(o.id)}
          >
            <span className="k-choice-mark" aria-hidden="true">
              {pick === o.id ? <CheckCircle size={18} weight="fill" /> : <Circle size={18} />}
            </span>
            <span className="k-choice-title">
              {parts ? parts[1] : o.text}
              {advice && (
                <em>
                  {advice.kind === 'practice'
                    ? t('推荐', 'Recommended')
                    : t('AI 建议', 'AI suggestion')}
                </em>
              )}
            </span>
            {parts && <span className="k-choice-copy">{parts[2]}</span>}
            {advice && <small>{advice.reason}</small>}
          </button>
        )
      })}
      <button
        type="button"
        className="answer"
        aria-pressed={pick === 'custom'}
        disabled={busy}
        onClick={() => choose('custom')}
      >
        <span className="k-choice-mark" aria-hidden="true">
          {pick === 'custom' ? <CheckCircle size={18} weight="fill" /> : <Circle size={18} />}
        </span>
        <span className="k-choice-title">{t('自己填写', 'Write my own')}</span>
      </button>
      {pick === 'custom' && (
        <textarea
          autoFocus={!resume}
          disabled={busy}
          aria-label={t('自定义回答', 'Custom answer')}
          rows={2}
          value={custom[q.id] || ''}
          onChange={(e) => save({ ...state, custom: { ...custom, [q.id]: e.target.value } })}
        />
      )}
      {last && missingRequired >= 0 && missingRequired !== index && (
        <p className="k-question-hint" role="status">
          {t(`第 ${missingRequired + 1} 题尚未作答，可点击上方进度条或“上一题”补齐。`,
            `Question ${missingRequired + 1} still needs an answer. Jump back using the step bar or Back.`)}
        </p>
      )}
      <footer>
        {index > 0 && (
          <button type="button" className="quiet" disabled={busy} onClick={() => move(index - 1)}>
            {t('上一题', 'Back')}
          </button>
        )}
        {optional && (pick || custom[q.id]?.trim()) && (
          <button type="button" className="quiet" disabled={busy} onClick={clearCurrent}>
            {t('暂不作答', 'Skip')}
          </button>
        )}
        {hasRecommendedOptions && (
          <button
            type="button"
            className="quiet k-questions-recommend-all"
            data-testid="questions-accept-recommended"
            disabled={busy}
            onClick={acceptAllRecommended}
          >
            {t('全部按推荐直接开始', 'Use all recommended')}
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy || (!last && !optional && !answers[q.id]?.trim()) || (last && !canSubmit)}
          onClick={next}
        >
          {!last ? t('下一题', 'Next')
            : matching ? t('只续画原型', 'Resume page only')
              : resume ? t('提交修改', 'Submit changes') : t('提交回答', 'Submit answers')}
          <ArrowRight size={15} />
        </button>
      </footer>
    </section>
  )
}

function OutstandingChanges({ model, t }) {
  const changes = model.kernel?.unimplemented
  if (!changes?.length) return null
  return (
    <section className="kw-outstanding" aria-label={t('未落实的要求', 'Outstanding changes')}>
      <h3>{t('未落实的要求', 'Outstanding changes')}</h3>
      {changes.map((change) => {
        const quotes = change.quotes ?? []
        const original = (!quotes.length || change.unlocated > 0)
          && model.turns.find((turn) => turn.requestId === change.requestId)?.text
        return (
          <div key={change.requestId}>
            {quotes.length > 0 && <details>
              <summary>{t('查看未落实内容', 'View outstanding content')}</summary>
              {quotes.map((quote, index) => <p key={index}>{quote}</p>)}
            </details>}
            {original && <details>
              <summary>{t('查看本轮原话', 'Read the original request')}</summary>
              <p>{original}</p>
            </details>}
            <details>
              <summary>{t('撤回这项要求', 'Withdraw this request')}</summary>
              <button type="button" className="outline" disabled={model.busy}
                onClick={() => model.act('withdrawUnimplemented', { requestId: change.requestId, confirmed: true })}>
                {t('确认撤回', 'Confirm withdrawal')}
              </button>
            </details>
          </div>
        )
      })}
    </section>
  )
}

export function KernelConversation({
  p,
  patch,
  t,
  en,
  model,
  developer = true,
  inputRef,
  notify,
  locate,
  actor,
  resume,
  reference,
  referenceStale,
  validateReference,
  clearReference,
  attachments = [],
  addAttachments,
  removeAttachment,
  clearAttachments,
  restoreAttachments,
  settings,
  onChangeSettings,
  providers,
  onOpenSettings,
  understandingEntries = [],
  activeBlueprintPayload = null,
  liveBlueprintSpec = null,
  understandingObservations = [],
  onOpenBlueprint,
  onCloseBlueprint,
  onSelectUnderstandingEntry,
  onCiteFromBlueprint,
  onRevokeDefaultFromOverview,
}) {
  const { kernel, turns, steps, loading, problem, send, busy, refresh, compactContext, undoToTurn, trialAction } = model
  const handleUndoToTurn = undoToTurn ? async (targetRequestId) => {
    const res = await undoToTurn(targetRequestId)
    if (res?.ok) {
      notify?.(t(
        `已回退到此步（移除后续 ${res.removedTurns ?? 0} 轮，原数据已安全归档）`,
        `Rolled back to this step (${res.removedTurns ?? 0} later turn(s) archived)`,
      ))
    } else {
      notify?.(issue(res?.error || 'UNAVAILABLE', t))
    }
  } : null
  const workStyle = settings?.workStyle === 'engineering' ? 'engineering' : 'knowledge'
  const selectedModelId = settings?.selectedModelId || providers?.activeModelId || 'deepseek-flash'
  const selectedHarnessId = settings?.selectedHarnessId || providers?.activeHarnessId || 'aisep-kernel-native'
  const handleSelectModel = (nextModelId) => {
    onChangeSettings?.({ ...settings, selectedModelId: nextModelId })
  }
  const handleCompactContext = async () => {
    if (!compactContext) return
    const res = await compactContext()
    if (res?.ok) {
      const saved = Number(res.compaction?.savedTokens) || 0
      const count = Number(res.compaction?.compactedCount) || 0
      notify?.(count > 0
        ? t(`已整理 ${count} 轮旧历史，释放约 ${formatTokenCount(saved)} tokens`, `Compacted ${count} turns (~${formatTokenCount(saved)} tokens saved)`)
        : t('当前历史已很精简，无需压缩。', 'History is already compact.'))
    } else {
      notify?.(issue(res?.error || 'UNAVAILABLE', t))
    }
  }
  const [sentMedia, setSentMedia] = useState({})
  const [zoomShot, setZoomShot] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [recentHeight, setRecentHeight] = useState(0)
  const [isDraggingRecent, setIsDraggingRecent] = useState(false)
  const [hasUnreadInReading, setHasUnreadInReading] = useState(false)
  const recentLogId = useId()
  const pendingMediaRef = useRef(null)
  const checkingReference = useRef(false)
  const currentSubmission = useRef(null)
  const midStackRef = useRef(null)
  const recentLogRef = useRef(null)
  const recentGrabRef = useRef(null)
  const recentDragRef = useRef(null)
  const recentNoTapRef = useRef(false)
  const savedThreadScrollRef = useRef(0)
  const wasUnderstandingOpenRef = useRef(false)
  const lastSeenTurnRef = useRef({ count: turns.length, id: turns.at(-1)?.requestId ?? null })
  const turnsArrivedWhileReadingRef = useRef(false)
  const log = useRef(),
    thread = useRef(),
    file = useRef(),
    follow = useRef()
  follow.current = locate
  const isUnderstandingOpen = Boolean(!developer && activeBlueprintPayload)
  const locale = en ? 'en' : 'zh-CN',
    card = currentCard(turns, kernel),
    flight = p.inFlight
  const owner = actor || 'start'
  const draft = p.drafts[owner] || {}
  const text = draft.text ?? (!card && resume ? resume.text : '')
  currentSubmission.current = { project:p.id, actor, text, referenceId:reference?.contextReference?.id }
  const matching = !!resume && !card && resume.text === text &&
    !referenceStale && resume.reference?.binding === reference?.binding &&
    resume.contextReference?.id === reference?.contextReference?.id
  const saveDraft = (fields) => patch(p.id, (pr) => ({
    ...pr, drafts: { ...pr.drafts, [owner]: { ...pr.drafts[owner], ...fields } },
  }))
  const setText = (nextText) => saveDraft({ text: nextText })
  // Old browser drafts predate per-actor storage. Only initial cards have no actor.
  const localAnswers = draft.answers ?? (owner === 'start' && card?.hash && !resume && p.answers
    ? { ...p.answers, hash: card.hash } : null)
  const ownError = p.failed && p.failed.owner !== owner ? null : p.error
  const recovered = resume && ['VIEW_INTERRUPTED', 'UI_INVALID', 'INTERRUPTED'].includes(ownError)
  const error = problem || (!loading && !recovered && ownError)
  const pending = !!flight || loading
  const disabled = busy || !!card || referenceStale
  const editorDisabled = loading && !kernel && !flight
  const showComposer = !card || !!flight || !!draft.text
  const welcome = !kernel?.current && !turns.length && !pending && !error && !resume
  const cardTurn = card && turns.find((turn) => turn.requestId === card.requestId)
  const cardActor = cardTurn?.contextReference?.scope?.actor ?? cardTurn?.reference?.actor
  const generationError = !problem && isGenerationFailure(error)
  const savedReplies = generationError && failedCardAnswers(card, p.failed, owner)
  const stored = savedReplies ? questionState(card, localAnswers, { answers:savedReplies }) : localAnswers
  const versionHint = generationError && (kernel?.current
    ? t(`已采用的 V${kernel.current.number} 和试用数据保持原样。`,
      `Adopted V${kernel.current.number} and its trial data are unchanged.`)
    : t('第一版还没有生成。', 'The first version has not been created yet.'))
  const retryInEditor = generationError ||
    ['VIEW_INTERRUPTED', 'UI_INVALID', 'STALE_VIEW', 'MODEL_ERROR', 'INTERRUPTED'].includes(error)
  const failedText = !pending && p.failed?.owner === owner && p.failed.text !== text && p.failed.text
  let retryHint = ''
  if (retryInEditor && !problem && !resume) {
    if (!card) {
      if (text.trim()) {
        retryHint = failedText
          ? t('当前草稿已保留，可展开查看上次提交。', 'Your draft is saved. Expand to see the previous submission.')
          : generationError
            ? t('文字还在输入框里。', 'Your text is still in the message box.')
            : t('文字还在输入框里，可以直接再发送。', 'Your text is still in the message box. You can send it again.')
      } else {
        retryHint = failedText && generationError
          ? t('可从「上次发送的文字」取回原话。', 'Your text can be restored from “Previous submission”.')
          : generationError ? t('输入框现在为空。', 'The message box is empty.')
            : t('输入框是空的，请重新输入后发送。', 'The message box is empty. Enter your request and send it again.')
      }
    } else if (!cardActor || cardActor === actor) {
      const answers = answerValues(card, questionState(card, stored))
      const answered = Object.values(answers).filter((text) => text?.trim()).length
      const missingRequired = card.questions.filter((item) => !isQuestionOptional(item) && !answers[item.id]?.trim()).length
      if (!answered) {
        retryHint = t('题卡里没有可恢复的回答。', 'There are no answers to restore on this card.')
      } else if (missingRequired > 0) {
        retryHint = t('题卡上还有部分回答。', 'Some answers are still on the card.')
      } else {
        retryHint = t('回答还在题卡上。', 'Your answers are still on the card.')
      }
    }
  }
  const activeUnderstandingSpec = kernel?.preview ?? kernel?.current
  const entryByRequest = new Map(understandingEntries.filter((entry) => entry?.requestId).map((entry) => [entry.requestId, entry]))
  const standaloneCurrentEntry = !turns.length ? (understandingEntries[0] ?? null) : null
  const activeRoleId = kernel?.actors?.find((a) => a.id === actor)?.roles?.[0] ?? null
  const rawAiDefaults = kernel?.visualModel?.aiDefaults ??
    activeUnderstandingSpec?.aiDefaults ??
    turns?.at(-1)?.result?.aiDefaults ?? []
  const handleRevokeDefault = model.revokeDefault ? async (id) => {
    const res = await model.revokeDefault(id, owner)
    if (res?.ok) notify?.(t('已提出关闭请求，请核对预览后决定是否采用。', 'Close requested. Review the preview before applying it.'))
    else if (res?.turn?.status === 'blocked') {
      notify?.(t('未能关闭该默认护栏，请查看下方原因。', 'Could not disable this default. See details below.'))
    }
  } : null

  const maxRecentPull = () => {
    const h = midStackRef.current?.offsetHeight || 680
    return Math.max(120, Math.min(390, Math.round(h * 0.56)))
  }
  const setRecentLift = (px, scrollToBottom = false) => {
    const next = Math.min(Math.max(0, Math.round(px)), maxRecentPull())
    setRecentHeight(next)
    if (next > 0) {
      setHasUnreadInReading(false)
      if (scrollToBottom) {
        requestAnimationFrame(() => {
          const el = recentLogRef.current
          if (el) el.scrollTop = el.scrollHeight
        })
      }
    }
  }

  useEffect(() => {
    setRecentHeight(0)
    setHasUnreadInReading(false)
    wasUnderstandingOpenRef.current = false
  }, [p.id])

  useLayoutEffect(() => {
    const wasOpen = wasUnderstandingOpenRef.current
    if (isUnderstandingOpen && !wasOpen) {
      savedThreadScrollRef.current = thread.current?.scrollTop ?? 0
      turnsArrivedWhileReadingRef.current = false
      lastSeenTurnRef.current = { count: turns.length, id: turns.at(-1)?.requestId ?? null }
    } else if (!isUnderstandingOpen && wasOpen) {
      setRecentHeight(0)
      setHasUnreadInReading(false)
      if (thread.current && !turnsArrivedWhileReadingRef.current) {
        thread.current.scrollTop = savedThreadScrollRef.current
      }
    }
    wasUnderstandingOpenRef.current = isUnderstandingOpen
  }, [isUnderstandingOpen])

  useEffect(() => {
    const nextCount = turns.length
    const nextId = turns.at(-1)?.requestId ?? null
    const prev = lastSeenTurnRef.current
    const changed = nextCount !== prev.count || nextId !== prev.id
    lastSeenTurnRef.current = { count: nextCount, id: nextId }
    if (!isUnderstandingOpen) return
    if (changed) {
      turnsArrivedWhileReadingRef.current = true
      if (recentHeight === 0) setHasUnreadInReading(true)
      else if (recentLogRef.current) {
        requestAnimationFrame(() => {
          if (recentLogRef.current) recentLogRef.current.scrollTop = recentLogRef.current.scrollHeight
        })
      }
    }
  }, [turns.length, turns.at(-1)?.requestId, isUnderstandingOpen, recentHeight])

  useEffect(() => {
    if (!isUnderstandingOpen) return
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      if (document.querySelector('dialog[open], [data-testid="settings-modal"], [data-testid="kernel-export-review"]')) return
      if (event.target instanceof Element && event.target.closest('.dropdown, .k-model-menu')) return
      event.preventDefault()
      if (recentHeight > 0) {
        setRecentHeight(0)
        recentGrabRef.current?.focus({ preventScroll: true })
      } else {
        onCloseBlueprint?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isUnderstandingOpen, recentHeight, onCloseBlueprint])

  useEffect(() => {
    const area = thread.current
    if (!area || isUnderstandingOpen) return
    const focus =
      area.querySelector('.k-questions,.k-error,.k-running') ||
      area.querySelector('.k-turns > .turn:last-child')
    if (focus)
      area.scrollTop = Math.max(
        0,
        focus.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 22,
      )
  }, [turns.length, kernel?.session, flight?.requestId, error, card?.requestId, stored?.index, owner, !!resume, isUnderstandingOpen])
  useEffect(() => {
    const reqId = flight?.requestId
    if (!reqId || !pendingMediaRef.current) return
    const captured = pendingMediaRef.current
    pendingMediaRef.current = null
    setSentMedia((prev) => ({ ...prev, [reqId]: captured }))
  }, [flight?.requestId])
  useEffect(() => {
    if (!p.sync || !error) return
    const failedMedia = sentMedia[p.sync]
    if (failedMedia?.screenshots?.length && restoreAttachments && p.failed?.owner === owner) {
      restoreAttachments(actor, failedMedia.screenshots)
      setSentMedia((prev) => {
        const next = { ...prev }
        delete next[p.sync]
        return next
      })
    }
  }, [p.sync, error, p.failed?.owner, owner])
  useEffect(() => {
    const completed = turns.find((turn) => turn.requestId === p.sync)
    if (!pending && !error && !resume && !draft.text && reference && completed?.status !== 'blocked' &&
        (reference.contextReference?.id && completed?.contextReference?.id === reference.contextReference.id ||
          reference.binding && completed?.reference?.binding === reference.binding)) clearReference()
  }, [p.sync, pending, turns, error, resume, draft.text, reference, clearReference])
  async function submit() {
    if (!text.trim() || disabled || matching || checkingReference.current) return
    if (/^css:#[A-Za-z_][\w-]*$/u.test(reference?.contextReference?.target?.id || '') && reference.contextReference.source?.pageHash) {
      const submitted = currentSubmission.current
      checkingReference.current = true
      let valid
      try { valid = await validateReference?.(reference) } finally { checkingReference.current = false }
      if (!valid) {
        notify?.(t('页面元素已变化，请重新选择；输入已保留。', 'The page element changed. Reselect it; your draft is kept.'))
        return
      }
      const current = currentSubmission.current
      if (current.project !== submitted.project || current.actor !== submitted.actor || current.text !== submitted.text ||
          current.referenceId !== submitted.referenceId) return
    }
    const rawText = text
    const hasBinding = !!reference && reference.kind !== 'ui' && reference.kind !== 'blueprint' && !!reference.binding
    const pendingFiles = attachments.slice()
    if (pendingFiles.length || reference) {
      pendingMediaRef.current = {
        displayText: rawText,
        quote: reference?.quote || '',
        uiElement: reference?.uiElement ?? null,
        uiThumb: reference?.previewDataUrl ?? null,
        screenshots: pendingFiles,
      }
    } else {
      pendingMediaRef.current = null
    }
    if (pendingFiles.length) clearAttachments?.(actor)
    send({
      text: rawText,
      ...(pendingFiles.length && { pendingAttachments: pendingFiles }),
      ...(reference?.contextReference && { contextReference:reference.contextReference }),
      ...(hasBinding && { reference:Object.fromEntries(['actor','session','entity','id','rev','binding','read','revision']
        .filter(key => reference[key] !== undefined).map(key => [key, reference[key]])) }),
    }, owner)
  }
  async function ingestFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean)
    if (!files.length) return
    const allowedExt = /\.(png|jpe?g|webp|gif|pdf|docx|xlsx|csv|txt|md)$/i
    const maxBytes = 15 * 1024 * 1024
    const parsed = []
    for (const f of files) {
      const mime = String(f.type || '').toLowerCase()
      const okType = mime.startsWith('image/') || allowedExt.test(f.name || '')
      if (!okType) {
        notify?.(t(
          `暂不支持「${f.name}」，支持图片、PDF、Word、Excel/CSV 及文本文件。`,
          `Unsupported file "${f.name}". Supported: images, PDF, Word, Excel/CSV, and text.`,
        ))
        continue
      }
      if (f.size > maxBytes) {
        notify?.(t(
          `「${f.name}」超过 15 MB 上限，请压缩后再试。`,
          `"${f.name}" exceeds the 15 MB limit.`,
        ))
        continue
      }
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(reader.error || new Error('READ_FAILED'))
        reader.readAsDataURL(f)
      }).catch(() => null)
      if (!dataUrl) continue
      const isImg = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')
      parsed.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind: isImg ? 'image' : 'document',
        name: f.name || (isImg ? `pasted-image-${Date.now()}.png` : 'attachment'),
        label: f.name || (isImg ? t('粘贴图片', 'Pasted image') : t('文档附件', 'Document')),
        mime: f.type || (isImg ? 'image/png' : 'application/octet-stream'),
        size: f.size,
        dataUrl,
      })
    }
    if (parsed.length) {
      addAttachments?.(parsed, actor)
      inputRef.current?.focus()
    }
  }
  async function attach(e) {
    const files = e.target.files
    await ingestFiles(files)
    e.target.value = ''
  }
  function handlePaste(e) {
    const items = Array.from(e.clipboardData?.items || [])
    const pastedFiles = items
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter(Boolean)
    if (pastedFiles.length > 0) {
      e.preventDefault()
      ingestFiles(pastedFiles)
    }
  }
  function handleDrop(e) {
    e.preventDefault()
    setDragOver(false)
    if (editorDisabled) return
    const files = e.dataTransfer?.files
    if (files?.length) ingestFiles(files)
  }
  const activeQuestionCard = card && !flight ? (cardActor && cardActor !== actor ? (
    <div className="k-page-notice" role="status">
      {t('请切回引用记录时的身份作答。', 'Switch back to the identity that selected the record to answer.')}
    </div>
  ) : (
    <Questions
      key={`${owner}/${card.requestId}`}
      {...{
        card,
        t,
        busy,
        resume,
        error: kernel?.viewError,
        stored,
        save: (answers) => saveDraft({ answers }),
        submit: (body) => send(body, owner),
      }}
    />
  )) : null

  const activePendingBlock = flight ? (
    <Pending
      {...{ steps, locale, developer, t }}
      onCancel={!flight.owner || flight.owner === owner ? model.abortRequest : undefined}
      media={sentMedia[flight.requestId] ?? null}
      onZoom={setZoomShot}
      flight={flight.owner && flight.owner !== owner ? { startedAt: flight.startedAt } : flight}
    />
  ) : null

  const activeErrorBlock = error ? (
    <div className="k-error" role="alert">
      <WarningCircle size={19} />
      <div>
        {[issue(error, t), versionHint, retryHint].filter(Boolean).join(' ')}
        {generationError && (
          <details key={error}>
            <summary>{t('错误详情', 'Error details')}</summary>
            <code>{error}</code>
          </details>
        )}
      </div>
      {p.remoteId && !generationError && !['VIEW_INTERRUPTED', 'UI_INVALID', 'STALE_VIEW', 'REQUEST_STOPPED'].includes(error) && (
        <button
          onClick={() => {
            patch(p.id, { error: null })
            refresh()
          }}
        >
          <ArrowsClockwise size={15} />
          {t('重新载入', 'Reload')}
        </button>
      )}
    </div>
  ) : null

  const onRecentPointerDown = (event) => {
    if (event.button !== 0) return
    recentNoTapRef.current = false
    const el = recentLogRef.current
    recentDragRef.current = {
      y: event.clientY,
      h: recentHeight,
      atBottom: !el || (el.scrollHeight - el.scrollTop - el.clientHeight < 12),
    }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
  }
  const onRecentPointerMove = (event) => {
    const drag = recentDragRef.current
    if (!drag) return
    const dy = drag.y - event.clientY
    if (!recentNoTapRef.current && Math.abs(dy) < 4) return
    recentNoTapRef.current = true
    setIsDraggingRecent(true)
    setRecentLift(drag.h + dy, drag.h === 0 || drag.atBottom)
  }
  const onRecentPointerEnd = () => {
    if (!recentDragRef.current) return
    recentDragRef.current = null
    setIsDraggingRecent(false)
    if (recentNoTapRef.current) {
      setRecentLift(recentHeight < 85 ? 0 : Math.max(140, recentHeight), false)
      setTimeout(() => { recentNoTapRef.current = false }, 220)
    }
  }
  const onRecentClick = (event) => {
    if (recentNoTapRef.current && event.detail) {
      recentNoTapRef.current = false
      return
    }
    setRecentLift(recentHeight > 0 ? 0 : Math.min(230, maxRecentPull()), true)
  }
  const onRecentKeyDown = (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'Home') setRecentLift(0, false)
    else if (event.key === 'End') setRecentLift(maxRecentPull(), true)
    else if (event.key === 'ArrowUp') setRecentLift(Math.max(150, recentHeight + 55), true)
    else setRecentLift(recentHeight < 155 ? 0 : recentHeight - 55, true)
  }

  return (
    <div className={isUnderstandingOpen ? 'k-mid-stack is-reading' : 'k-mid-stack'} ref={midStackRef}>
      <div className="thread k-thread" ref={thread} hidden={isUnderstandingOpen}>
        <div className="thread-in">
          {welcome && (
            <div className="welcome">
              <Brand size={35} />
              <h2>{t('想做个什么软件？', 'What would you like to build?')}</h2>
              <p>
                {t(
                  '先说说谁会用它，想解决什么问题。',
                  'Start with who will use it and what they need.',
                )}
              </p>
            </div>
          )}
          <div ref={log} className="k-log">
            <div className="k-turns">
              {turns.map((turn, idx) => {
                const entry = entryByRequest.get(turn.requestId) ?? null
                return (
                  <Turn
                    key={turn.requestId}
                    {...{ turn, turns, kernel, t, locale, en, developer }}
                    projectId={p.remoteId}
                    workStyle={workStyle}
                    showStrategyHint={!!settings?.showStrategyHintInChat}
                    understandingEntry={entry}
                    activeRoleId={activeRoleId}
                    rawAiDefaults={rawAiDefaults}
                    onRevokeDefault={handleRevokeDefault}
                    busy={busy}
                    suppressFailureReply={Boolean(generationError && p.failed?.requestId === turn.requestId &&
                      turn.status === 'blocked' && turn.result?.unimplemented?.code === error)}
                    canUndo={Boolean(turns.length > 1 && idx < turns.length - 1 && !busy && !pending && handleUndoToTurn)}
                    onUndoToTurn={handleUndoToTurn}
                    media={sentMedia[turn.requestId] ?? null}
                    onZoom={setZoomShot}
                    onLocate={(ref) => follow.current?.(ref)}
                    onOpenBlueprint={onOpenBlueprint}
                    activeBlueprintKey={activeBlueprintPayload?.entryKey ?? null}
                  />
                )
              })}
            </div>
            {standaloneCurrentEntry && (
              <KernelUnderstandingPill
                kernel={kernel}
                spec={standaloneCurrentEntry.spec}
                previous={standaloneCurrentEntry.previous}
                isPreview={standaloneCurrentEntry.isPreview}
                isHistory={false}
                turnEntry={standaloneCurrentEntry}
                testId={standaloneCurrentEntry.testId}
                activeRoleId={activeRoleId}
                aiDefaults={rawAiDefaults}
                onRevokeDefault={handleRevokeDefault}
                busy={busy}
                onLocate={(ref) => follow.current?.(ref)}
                onOpenBlueprint={onOpenBlueprint}
                isBlueprintActive={activeBlueprintPayload?.entryKey === standaloneCurrentEntry.key}
                t={t}
                en={en}
              />
            )}
          </div>
          {!isUnderstandingOpen && !flight && kernel?.pendingPlan && (
            <KernelPlanCard
              pendingPlan={kernel.pendingPlan}
              busy={busy}
              autoContinue={!!settings?.planAutoContinue}
              countdownSec={settings?.planCountdownSec || 5}
              onOpenSettings={onOpenSettings}
              t={t}
              onApprove={model.approvePlan ? async (planId, note) => {
                const res = await model.approvePlan(planId, note, owner)
                if (res?.ok) notify?.(t('方案已开始执行并完成。', 'Plan executed.'))
                else if (res?.turn?.status === 'blocked') {
                  notify?.(t('方案执行未通过检查，请查看下方原因。', 'Plan execution was blocked. See details below.'))
                }
              } : null}
              onDiscard={model.discardPlan ? async (planId) => {
                const res = await model.discardPlan(planId)
                if (res) notify?.(t('已放弃该方案', 'Plan discarded'))
              } : null}
            />
          )}
          {!isUnderstandingOpen && activePendingBlock}
          {!isUnderstandingOpen && !flight && p.requestNotice === 'committed' && (
            <div className="k-page-notice" role="status">
              {t('本轮已完成并提交，停止请求没有撤回结果。', 'This turn was already committed; the stop request did not undo it.')}
            </div>
          )}
          {!isUnderstandingOpen && activeErrorBlock}
          {!isUnderstandingOpen && failedText && (
            <details className="kw-failed-draft">
              <summary>{t('上次发送的文字', 'Previous submission')}</summary>
              <p>{failedText}</p>
              <button type="button" className="outline" onClick={() => {
                setText([text, failedText].filter(Boolean).join('\n\n'))
                inputRef.current?.focus()
              }}>{t('加入草稿', 'Add to draft')}</button>
            </details>
          )}
          {!isUnderstandingOpen && activeQuestionCard}
          {welcome && (
            <div className="starters">
              <small>{t('从一句话开始', 'Start with a sentence')}</small>
              {[
                t('我想做一个轻量的留言板。', 'I want to build a lightweight message board.'),
                t('帮我做一个个人阅读清单。', 'Build a personal reading list.'),
                t('我们团队需要一个设备借还登记工具。', 'Our team needs to track equipment loans.'),
              ].map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    setText(s)
                    inputRef.current?.focus()
                  }}
                >
                  {s}
                  <ArrowUp size={15} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {isUnderstandingOpen && (
        <KernelProjectUnderstanding
          {...activeBlueprintPayload}
          interimUnderstanding={!activeBlueprintPayload.isHistory && flight?.requestId && model.interimUnderstanding?.requestId === flight.requestId ? model.interimUnderstanding : null}
          projectTitle={p.title}
          turnEntries={understandingEntries}
          activeEntryKey={activeBlueprintPayload.entryKey}
          onSelectEntry={onSelectUnderstandingEntry}
          comparisonSpec={activeBlueprintPayload.isHistory ? liveBlueprintSpec : null}
          comparisonIsPreview={Boolean(kernel?.preview)}
          pending={!activeBlueprintPayload.isHistory ? (kernel?.unimplemented ?? []) : []}
          aiDefaults={activeBlueprintPayload.spec?.aiDefaults ?? (!activeBlueprintPayload.isHistory ? kernel?.visualModel?.aiDefaults : null) ?? []}
          onRevokeDefault={onRevokeDefaultFromOverview}
          busy={busy}
          observations={understandingObservations}
          reference={!referenceStale && reference?.kind !== 'blueprint' ? reference : null}
          onClose={onCloseBlueprint}
          onCite={onCiteFromBlueprint}
          t={t}
          en={en}
        />
      )}

      <div className={isUnderstandingOpen ? 'k-lower is-reading' : 'k-lower'}>
        {isUnderstandingOpen && (
          <div className={`k-recent-sheet${recentHeight > 0 ? ' is-open' : ''}${isDraggingRecent ? ' is-dragging' : ''}`}>
            <button
              ref={recentGrabRef}
              type="button"
              className="k-recent-grab"
              data-testid="recent-chat-toggle"
              aria-expanded={recentHeight > 0}
              aria-controls={recentLogId}
              aria-label={recentHeight > 0
                ? t('收起最近对话，可上下拖动', 'Collapse recent chat, drag up or down')
                : t('展开最近对话，可上下拖动', 'Expand recent chat, drag up or down')}
              onPointerDown={onRecentPointerDown}
              onPointerMove={onRecentPointerMove}
              onPointerUp={onRecentPointerEnd}
              onPointerCancel={onRecentPointerEnd}
              onClick={onRecentClick}
              onKeyDown={onRecentKeyDown}
            >
              <span className="k-recent-grip" aria-hidden="true" />
              <span className="k-recent-title">
                <ChatsCircle size={14} aria-hidden="true" />
                <span>{t('最近对话', 'Recent chat')}</span>
                {flight && <span className="k-recent-status">{t('处理中…', 'Working…')}</span>}
                {!flight && hasUnreadInReading && recentHeight === 0 && (
                  <span className="k-recent-new" data-testid="recent-chat-unread">{t('有新回复', 'New reply')}</span>
                )}
                {!flight && card && recentHeight === 0 && (
                  <span className="k-recent-new">{t('待确认问题', 'Open questions')}</span>
                )}
              </span>
              <span className="k-recent-chev" aria-hidden="true">
                {recentHeight > 0 ? <CaretDown size={13} /> : <CaretUp size={13} />}
              </span>
            </button>
            {recentHeight > 0 && (
              <div
                id={recentLogId}
                ref={recentLogRef}
                className="k-recent-log"
                data-testid="recent-chat-log"
                style={{ height: `${recentHeight}px` }}
                aria-label={t('最近对话', 'Recent chat')}
              >
                {turns.map((turn) => (
                  <Turn
                    key={turn.requestId}
                    {...{ turn, turns, kernel, t, locale, en, developer }}
                    projectId={p.remoteId}
                    workStyle={workStyle}
                    understandingEntry={entryByRequest.get(turn.requestId) ?? null}
                    recentMode
                    suppressFailureReply={Boolean(generationError && p.failed?.requestId === turn.requestId &&
                      turn.status === 'blocked' && turn.result?.unimplemented?.code === error)}
                    media={sentMedia[turn.requestId] ?? null}
                    onZoom={setZoomShot}
                    onLocate={(ref) => follow.current?.(ref)}
                    onOpenBlueprint={onOpenBlueprint}
                    activeBlueprintKey={activeBlueprintPayload?.entryKey ?? null}
                  />
                ))}
                {activePendingBlock}
                {activeErrorBlock}
                {activeQuestionCard}
              </div>
            )}
          </div>
        )}
        <OutstandingChanges {...{ model, t }} />
        {showComposer && (
          <div className="compose-wrap">
            {!card && resume && <PageNotice {...{ t, resume }} error={kernel.viewError} changed={!matching} />}
            <div
              className={'composer' + (dragOver ? ' is-drag-over' : '')}
              onDragOver={(e) => {
                if (editorDisabled) return
                e.preventDefault()
                if (!dragOver) setDragOver(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false)
              }}
              onDrop={handleDrop}
            >
              {reference && (
                <div
                  className={'reference' + (reference.kind === 'ui' || reference.uiElement ? ' is-ui' : reference.kind === 'blueprint' ? ' is-ui is-blueprint' : '')}
                  title={reference.uiElement?.cssPath || undefined}
                  data-testid={reference.kind === 'ui' ? 'ui-element-reference' : reference.kind === 'blueprint' ? 'blueprint-reference' : 'record-reference'}
                >
                  {reference.previewDataUrl && (
                    <button
                      type="button"
                      className="ref-thumb"
                      onClick={() => setZoomShot({ dataUrl: reference.previewDataUrl, label: reference.quote })}
                      aria-label={t('放大元素预览图', 'Zoom element preview')}
                    >
                      <img src={reference.previewDataUrl} alt="" />
                    </button>
                  )}
                  {reference.kind === 'ui' ? <Crosshair size={14} /> : reference.kind === 'blueprint' ? <SquaresFour size={14} weight="duotone" /> : <Selection size={14} />}
                  <span>{reference.quote}</span>
                  {referenceStale && <small>{t('请重新选择或移除引用', 'Reselect or remove this reference')}</small>}
                  {!referenceStale && !reference.binding && reference.contextReference?.target?.id?.startsWith('css:') &&
                    <small>{reference.contextReference.source?.pageHash && /^css:#[A-Za-z_][\w-]*$/u.test(reference.contextReference.target.id)
                      ? t('发送时会核对当前页面和目标；失效时请重新选择。', 'The current page and target will be checked when you send. Reselect if they are no longer valid.')
                      : t('此页面元素的位置尚未核实；可以提问，修改请移除引用后描述目标。', 'This page location is unverified; ask about it, or remove the reference and describe the target to change it.')}</small>}
                  <IconButton
                    as={X}
                    size={13}
                    label={t('取消引用', 'Remove reference')}
                    onClick={() => {
                      if (resume?.reference || resume?.contextReference) saveDraft({
                        ...(resume.reference && { removedBinding:resume.reference.binding }),
                        ...(resume.contextReference && { removedContextReferenceId:resume.contextReference.id }),
                      })
                      clearReference()
                    }}
                  />
                </div>
              )}
              {attachments.length > 0 && (
                <div className="compose-attachments" data-testid="compose-attachments" aria-label={t('已添加附件', 'Attached files')}>
                  {attachments.map((att) => (
                    isImageAttachment(att) ? (
                      <div key={att.id} className="attach-card">
                        <button
                          type="button"
                          className="attach-preview"
                          onClick={() => setZoomShot(att)}
                          title={att.label || att.name || t('点击放大查看图片', 'Click to zoom image')}
                          aria-label={att.label || att.name || t('查看图片', 'View image')}
                        >
                          <img src={att.dataUrl} alt={att.label || att.name || t('图片附件', 'Image attachment')} />
                        </button>
                        <button
                          type="button"
                          className="attach-remove"
                          aria-label={t('移除附件', 'Remove attachment')}
                          onClick={() => removeAttachment?.(att.id)}
                        >
                          <X size={11} weight="bold" />
                        </button>
                        <span className="attach-meta">
                          {att.width && att.height ? `${att.width}×${att.height}` : formatAttachmentSize(att.size)}
                        </span>
                      </div>
                    ) : (
                      <div key={att.id} className="attach-doc-chip" data-testid="attach-doc-chip">
                        <FileText size={15} className="attach-doc-icon" aria-hidden="true" />
                        <div className="attach-doc-info">
                          <span className="attach-doc-name" title={att.name}>{att.name || att.label}</span>
                          <small className="attach-doc-meta">
                            {attachmentExtBadge(att.name, att.mime)} · {formatAttachmentSize(att.size)}
                          </small>
                        </div>
                        <button
                          type="button"
                          className="attach-doc-remove"
                          aria-label={t('移除附件', 'Remove attachment')}
                          onClick={() => removeAttachment?.(att.id)}
                        >
                          <X size={11} weight="bold" />
                        </button>
                      </div>
                    )
                  ))}
                </div>
              )}
              <textarea
                ref={inputRef}
                rows={2}
                value={text}
                disabled={editorDisabled}
                aria-label={t('对话', 'Chat')}
                placeholder={
                  attachments.length > 0 && !text.trim()
                    ? t('请补充一句说明（例如「参考这份表格做采购单」）…', 'Add a short note explaining what to do with the attachment…')
                    : pending
                      ? t('可以先写下一条，处理完成后再发送…', 'Draft your next message while this runs…')
                      : kernel?.preview
                        ? t('继续修改这份预览，或问一问结果…', 'Keep editing this preview, or ask about its results…')
                        : kernel?.current
                          ? t('说说你想怎么改…', 'What would you like to change?')
                          : t('描述你的想法，支持拖拽或粘贴图片与文档…', 'Describe your idea, or drop/paste images & documents…')
                }
                onChange={(e) => setText(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !disabled) {
                    e.preventDefault()
                    submit()
                  }
                }}
              />
              <div className="compose-bottom">
                <input
                  hidden
                  ref={file}
                  type="file"
                  multiple
                  accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,.docx,.xlsx,.csv,.txt,.md"
                  onChange={attach}
                />
                <IconButton
                  as={Paperclip}
                  label={t('添加图片或文档（PDF / Word / Excel / 文本）', 'Attach images or documents (PDF / Word / Excel / Text)')}
                  disabled={editorDisabled}
                  onClick={() => file.current.click()}
                />
                <ModelPicker
                  providers={providers}
                  selectedModelId={selectedModelId}
                  onSelectModel={handleSelectModel}
                  onOpenSettings={onOpenSettings}
                  t={t}
                  en={en}
                />
                <ContextMeter
                  contextUsage={kernel?.contextUsage ?? null}
                  kernel={kernel}
                  turns={turns}
                  providers={providers}
                  modelId={selectedModelId}
                  harnessId={selectedHarnessId}
                  canCompact={Boolean(p.remoteId && turns.length > 0 && !busy)}
                  compacting={trialAction === 'compactContext'}
                  onCompact={handleCompactContext}
                  onOpenSettings={onOpenSettings}
                  t={t}
                  en={en}
                />
                {isUnderstandingOpen && activeBlueprintPayload?.isHistory && (
                  <span className="k-compose-context" data-testid="compose-history-hint">
                    {t('发给当前项目', 'To current project')}
                  </span>
                )}
                {matching ? (
                  <button className="primary k-resume" disabled={disabled} onClick={() => {
                    setText(text)
                    send({ ...resume, resumeView: true }, owner)
                  }}>
                    {t('只续画原型', 'Resume page only')}
                    <ArrowRight size={15} />
                  </button>
                ) : (
                  <button
                    className="send"
                    aria-label={t('发送', 'Send')}
                    onClick={submit}
                    disabled={disabled || !text.trim()}
                  >
                    <ArrowUp size={18} weight="bold" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      <CaptureLightbox shot={zoomShot} close={() => setZoomShot(null)} t={t} />
    </div>
  )
}
