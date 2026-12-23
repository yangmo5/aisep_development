import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUp,
  CheckCircle,
  Circle,
  Paperclip,
  Selection,
  X,
  WarningCircle,
  ArrowsClockwise,
} from '@phosphor-icons/react'
import { Brand, IconButton } from './ui.jsx'
import { currentCard, answerBody, issue } from './kernel-client.mjs'
import { replyForTurn } from './kernel-conversation-reply.mjs'
import { answerValues, questionState, sameReplies, viewFailure } from './kernel-resume.mjs'
import { renderWorkspaceSummary } from './kernel-summary.mjs'
import {
  recordLabel,
  releaseKernelSummary,
} from '../../agent-v1/ui/studio/kernel-understanding.js'
import {
  phaseLabel,
  turnDuration,
  workTime,
  turnSummary,
  messagePresentation,
} from '../../agent-v1/ui/shared/conversation-content.js'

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
function Pending({ flight, steps, locale, t }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <div className="turn k-running">
      {flight.text && <Bubble text={flight.text} t={t} />}
      <div className="by">
        <Brand size={21} />
        <b>AISEP</b>
        <small>{workTime(Math.max(0, now - flight.startedAt), locale, true)}</small>
      </div>
      <p role="status">{phaseLabel(conversationPhase(steps.at(-1)?.key || 'submitting'), locale)}</p>
      {steps.length > 1 && (
        <details className="turn-trace">
          <summary>{t('阶段记录', 'Recorded steps')}</summary>
          {steps.slice(0, -1).map((s, i) => (
            <p key={i}>{phaseLabel(conversationPhase(s.key), locale).replace(/^正在/u, '')}</p>
          ))}
        </details>
      )}
    </div>
  )
}
function Bubble({ text, t, quote }) {
  const [open, toggle] = useState(false)
  const { collapsed, full, preview } = messagePresentation(text, 230)
  return (
    <div className="bubble">
      {quote && (
        <small>
          <Selection />
          {quote}
        </small>
      )}
      {open ? full : preview}
      {collapsed && (
        <button type="button" className="k-text-toggle" onClick={() => toggle(!open)}>
          {open ? t('收起', 'Collapse') : t('展开原话', 'Show more')}
        </button>
      )}
    </div>
  )
}
function Turn({ turn, turns, kernel, t, locale }) {
  const prior = turns.find((r) => r.requestId === (turn.intakeRequestId || turn.feedbackRequestId))
  const questions = prior?.result.intake?.questions || prior?.result.clarification?.questions
  const spec = [...(kernel?.history || []), kernel?.current].find(
    (v) => v?.number === turn.reference?.revision,
  )
  return (
    <div className="turn">
      {turn.text && (
        <Bubble
          {...{
            text: turn.text,
            t,
            quote: turn.reference && recordLabel(turn.reference, locale === 'zh-CN', spec?.labels),
          }}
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
      <div className="by">
        <Brand size={21} />
        <b>AISEP</b>
      </div>
      <p className="reply">{replyForTurn(turn, kernel, t, turns)}</p>
      <Activity {...{ turn, locale, t }} />
      <div className="k-history-slot" id={'turn-' + turn.requestId} />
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
          {resume.answers.map(({ questionId, text }, i) => (
            <p key={questionId}>{card.questions[i].text} <b>{text}</b></p>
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
    last = index === card.questions.length - 1
  const answers = answerValues(card, state)
  const body = answerBody(card, answers)
  const matching = sameReplies(resume, body)
  const choose = (id) => save({ ...state, values: { ...values, [q.id]: id } })
  const move = (n) => save({ ...state, index: n })
  function next() {
    if (!last) return move(index + 1)
    // A different browser can recover without having a local draft yet.
    if (resume) save(state)
    submit(matching ? { ...resume, resumeView: true } : body)
  }
  return (
    <section className="questions k-questions" aria-label={t('确认需求', 'Clarification')}>
      {resume && <PageNotice {...{ t, resume, error, card }} changed={!matching} />}
      {card.questions.length > 1 && (
        <div className="progress-label">
          <b>{index + 1} / {card.questions.length}</b>
          <div className="k-question-steps" aria-hidden="true">
            {card.questions.map((item, i) => (
              <i key={item.id} data-progress={i <= index ? 'reached' : 'next'} />
            ))}
          </div>
        </div>
      )}
      <h3>{q.text}</h3>
      {q.options.map((o) => {
        const advice = q.recommendation?.optionId === o.id && q.recommendation
        // Separate a short leading caption, never alter the submitted answer.
        const parts = /^([^：:\n\d]{2,22})(?:：|:\s+)(.+)$/u.exec(o.text)
        return (
          <button
            key={o.id}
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
      <footer>
        {index > 0 && (
          <button className="quiet" disabled={busy} onClick={() => move(index - 1)}>
            {t('上一题', 'Back')}
          </button>
        )}
        <button
          className="primary"
          disabled={busy || !answers[q.id]?.trim() || (last && body.answers.some((a) => !a.text))}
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
            {quotes.map((quote, index) => <p key={index}>{quote}</p>)}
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
  inputRef,
  notify,
  locate,
  actor,
  resume,
  reference,
  referenceStale,
  clearReference,
}) {
  const { kernel, turns, steps, loading, problem, send, busy, refresh } = model
  const log = useRef(),
    thread = useRef(),
    file = useRef(),
    follow = useRef()
  follow.current = locate
  const locale = en ? 'en' : 'zh-CN',
    card = currentCard(turns, kernel),
    flight = p.inFlight
  const owner = actor || 'start'
  const draft = p.drafts[owner] || {}
  const text = draft.text ?? (!card && resume ? resume.text : '')
  const matching = !!resume && !card && resume.text === text &&
    !referenceStale && resume.reference?.binding === reference?.binding
  const saveDraft = (fields) => patch(p.id, (pr) => ({
    ...pr, drafts: { ...pr.drafts, [owner]: { ...pr.drafts[owner], ...fields } },
  }))
  const setText = (text) => saveDraft({ text })
  // Old browser drafts predate per-actor storage. Only initial cards have no actor.
  const stored = draft.answers ?? (owner === 'start' && card?.hash && !resume && p.answers
    ? { ...p.answers, hash: card.hash } : null)
  const ownError = p.failed && p.failed.owner !== owner ? null : p.error
  const recovered = resume && ['VIEW_INTERRUPTED', 'UI_INVALID', 'INTERRUPTED'].includes(ownError)
  const error = problem || (!loading && !recovered && ownError)
  const pending = !!flight || loading
  const disabled = busy || !!card || referenceStale
  const editorDisabled = loading && !kernel && !flight
  const showComposer = !card || !!flight || !!draft.text
  const welcome = !kernel?.current && !turns.length && !pending && !error && !resume
  const cardActor = card && turns.find((turn) => turn.requestId === card.requestId)?.reference?.actor
  const generationError = ['CONTRACT_INVALID', 'EXPECTATION_INVALID', 'OUTPUT_TRUNCATED'].includes(error)
  const retryInEditor = generationError ||
    ['VIEW_INTERRUPTED', 'UI_INVALID', 'STALE_VIEW', 'MODEL_ERROR', 'INTERRUPTED'].includes(error)
  const failedText = !pending && p.failed?.owner === owner && p.failed.text !== text && p.failed.text
  let retryHint = ''
  if (retryInEditor && !problem && !resume) {
    if (!card) {
      retryHint = failedText && text.trim()
        ? t('当前草稿已保留，可展开查看上次提交。', 'Your draft is saved. Expand to see the previous submission.')
        : text.trim()
        ? t('文字还在输入框里，可以直接再发送。', 'Your text is still in the message box. You can send it again.')
        : t('输入框是空的，请重新输入后发送。', 'The message box is empty. Enter your request and send it again.')
    } else if (!cardActor || cardActor === actor) {
      const answers = answerValues(card, questionState(card, stored))
      const answered = Object.values(answers).filter((text) => text?.trim()).length
      if (!answered) {
        retryHint = t(
          '题卡里没有可恢复的回答，请作答后提交。',
          'There are no answers to restore on this card. Answer the questions and submit again.',
        )
      } else if (answered < card.questions.length) {
        retryHint = t('题卡上还有部分回答，补齐后可提交。', 'Some answers are still on the card. Complete the rest and submit.')
      } else {
        retryHint = t(
          '回答还在题卡上。可以原样再提交，也可以只改其中一题。',
          'Your answers are still on the card. You can submit them again as they are or change just one.',
        )
      }
    }
  }
  useLayoutEffect(() => {
    const el = log.current
    if (kernel?.current) renderWorkspaceSummary(el, kernel, t, (ref) => follow.current(ref))
    return () => releaseKernelSummary(el)
  }, [kernel, en])
  useEffect(() => {
    const area = thread.current
    if (!area) return
    const focus =
      area.querySelector('.k-questions,.k-error,.k-running') ||
      area.querySelector('.k-turns > .turn:last-child')
    if (focus)
      area.scrollTop = Math.max(
        0,
        focus.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop - 22,
      )
  }, [turns.length, kernel?.session, flight?.requestId, error, card?.requestId, stored?.index, owner, !!resume])
  useEffect(() => {
    const completed = turns.find((turn) => turn.requestId === p.sync)
    if (!pending && !error && !resume && !draft.text && reference && completed?.status !== 'blocked' &&
        completed?.reference?.binding === reference.binding) clearReference()
  }, [p.sync, pending])
  function submit() {
    if (!text.trim() || disabled || matching) return
    send({ text, ...(reference && { reference }) }, owner)
  }
  async function attach(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (f.size > 24576)
      return notify(t('请选用 24 KB 以内的文本。', 'Choose a text file under 24 KB.'))
    const content = await f.text()
    patch(p.id, (project) => ({ ...project, drafts: {
      ...project.drafts,
      [owner]: { ...project.drafts[owner], text: [project.drafts[owner]?.text ?? '', content].filter(Boolean).join('\n') },
    } }))
    inputRef.current?.focus()
  }
  return (
    <>
      <div className="thread k-thread" ref={thread}>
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
              {turns.map((turn) => (
                <Turn key={turn.requestId} {...{ turn, turns, kernel, t, locale }} />
              ))}
            </div>
          </div>
          {flight && <Pending {...{ steps, locale, t }}
            flight={flight.owner && flight.owner !== owner ? { startedAt: flight.startedAt } : flight} />}
          {error && (
            <div className="k-error" role="alert">
              <WarningCircle size={19} />
              <div>
                {issue(error, t)}{retryHint && ` ${retryHint}`}
                {generationError && (
                  <details key={error}>
                    <summary>{t('错误详情', 'Error details')}</summary>
                    <code>{error}</code>
                  </details>
                )}
              </div>
              {p.remoteId && !['VIEW_INTERRUPTED', 'UI_INVALID', 'STALE_VIEW'].includes(error) && (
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
          )}
          {failedText && (
            <details className="kw-failed-draft">
              <summary>{t('上次发送的文字', 'Previous submission')}</summary>
              <p>{failedText}</p>
              <button type="button" className="outline" onClick={() => {
                setText([text, failedText].filter(Boolean).join('\n\n'))
                inputRef.current?.focus()
              }}>{t('加入草稿', 'Add to draft')}</button>
            </details>
          )}
          {card && !flight && (cardActor && cardActor !== actor ? (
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
          ))}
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
      <OutstandingChanges {...{ model, t }} />
      {showComposer && (
        <div className="compose-wrap">
          {!card && resume && <PageNotice {...{ t, resume }} error={kernel.viewError} changed={!matching} />}
          <div className="composer">
            {reference && (
              <div className="reference">
                <Selection size={14} />
                <span>{reference.quote}</span>
                {referenceStale && <small>{t('请重新选择或移除引用', 'Reselect or remove this reference')}</small>}
                <IconButton
                  as={X}
                  size={13}
                  label={t('取消引用', 'Remove reference')}
                  onClick={() => {
                    if (resume?.reference) saveDraft({ removedBinding: resume.reference.binding })
                    clearReference()
                  }}
                />
              </div>
            )}
            <textarea
              ref={inputRef}
              rows={2}
              value={text}
              disabled={editorDisabled}
              aria-label={t('对话', 'Chat')}
              placeholder={
                pending
                  ? t('可以先写下一条，处理完成后再发送…', 'Draft your next message while this runs…')
                  : kernel?.preview
                    ? t('继续修改这份预览，或问一问结果…', 'Keep editing this preview, or ask about its results…')
                    : kernel?.current
                      ? t('说说你想怎么改…', 'What would you like to change?')
                      : t('描述你的想法…', 'Describe your idea…')
              }
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !disabled) {
                  e.preventDefault()
                  submit()
                }
              }}
            />
            <div className="compose-bottom">
              <input hidden ref={file} type="file" accept=".txt,.md" onChange={attach} />
              <IconButton
                as={Paperclip}
                label={t('导入文本或 Markdown', 'Import text or Markdown')}
                disabled={editorDisabled}
                onClick={() => file.current.click()}
              />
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
    </>
  )
}
