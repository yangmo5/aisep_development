import React from 'react'
import { ChatCircleText, ListChecks } from '@phosphor-icons/react'
import { CaretRight } from '@phosphor-icons/react'

export function EvidenceDisclosure({ label, summary, children }) {
  return (
    <details className="ki-evidence">
      <summary>
        <CaretRight size={13} className="ki-chevron" aria-hidden="true" />
        <strong>{label}</strong>
        {summary && <small>{summary}</small>}
      </summary>
      <div className="ki-evidence-body">{children}</div>
    </details>
  )
}

export function EvidenceList({ items }) {
  return (
    <ul className="ki-evidence-list">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  )
}

// The retrieval service persists these fixed messages in the request language.
// Keep project-specific reasons, titles and first-hand quotations as supplied.
const retrievalReasons = [
  ['每次产品复核都检查这一点。', 'This check is part of every product review.'],
  ['用户原话涉及这项参考的适用场景。', 'The user’s request covers this reference’s scope.'],
  ['首轮识别的业务概念提示可核对这一点。', 'A business concept from the first draft prompted this check.'],
  ['用户原话符合适用条件，可用于核对首项建议。', 'The user’s request fits the scope for checking a first-option recommendation.'],
  ['用户原话限定的范围与此项的适用条件不符。', 'The applicable scope falls outside what the user requested.'],
  ['这项实践用于实现阶段的检查。', 'This practice is for implementation checks.'],
  ['原话未满足使用这项标准规则的适用条件。', 'The user’s request does not meet the conditions for applying this standard rule.'],
]

// Keep each practice and version, but explain a shared retrieval decision once.
function Practices({ knowledge, t }) {
  const groups = new Map()
  for (const item of knowledge) {
    const { purpose, status } = item
    const message = retrievalReasons.find((pair) => pair.includes(item.reason))
    const reason = message ? t(...message) : item.reason
    const key = JSON.stringify([purpose, status, reason])
    if (!groups.has(key)) groups.set(key, { purpose, status, reason, items: [] })
    groups.get(key).items.push(item)
  }
  const statuses = {
    provided: t('供复核参考', 'Provided for review'),
    excluded: t('已排除', 'Excluded'),
  }
  return (
    <EvidenceDisclosure label={t('检索实践', 'Retrieved practices')}>
      {knowledge.some((item) => item.purpose === 'recommend') && (
        <p className="ki-evidence-note">{t('实际推荐以题卡为准。', 'See the question card for any recommendation.')}</p>
      )}
      {[...groups].map(([key, { purpose, status, reason, items }]) => {
        const scope = purpose === 'recommend'
          ? t('题卡首项', 'First option')
          : purpose === 'check' && status !== 'provided' && t('用于复核', 'Review context')
        const state = statuses[status] ?? t('状态未记录', 'Status unavailable')
        return (
          <div className="ki-evidence-group" key={key}>
            <b>{[scope, state].filter(Boolean).join(' · ')}</b>
            {reason && <p className="ki-evidence-note">{reason}</p>}
            <ul className="ki-evidence-list">
              {items.map((item, index) => {
                const reference = [item.title && item.title !== item.id && item.id, item.version].filter(Boolean).join(' · ')
                return (
                  <li key={index}>
                    {item.title || item.id}{reference && <> <code>{reference}</code></>}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </EvidenceDisclosure>
  )
}

export function RequestOverview({ text, answers = [], t }) {
  return (
    <div className="ki-request-overview">
      <div className="ki-original-request">
        <h4><ChatCircleText size={16} aria-hidden="true" />{t('原始需求', 'Original request')}</h4>
        <blockquote>{text || t('未找到对应轮次的原话', 'No linked request on record')}</blockquote>
      </div>
      {!!answers.length && <div className="ki-recorded-answers">
        <h4><ListChecks size={17} aria-hidden="true" />{t('既有实答', 'Submitted answers')}</h4>
        <dl>
          {answers.map(({ question, answer }, index) => (
            <div key={index}>
              <dt>{question || t('未关联题目', 'Question unlinked')}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      </div>}
    </div>
  )
}

export function RequestEvidence({ text, understanding, knowledge, onQuestion, onKnowledge, showOriginal = true, t }) {
  const seen = new Set([text?.trim().replaceAll('\r\n', '\n')])
  for (const item of understanding?.choices ?? []) if (item.quote) seen.add(item.quote.trim())
  const distinct = (items) => items?.filter((item) => {
    if (seen.has(item)) return false
    seen.add(item)
    return true
  })
  const facts = [
    [t('已明确的事实', 'Explicit facts'), distinct(understanding?.facts)],
    [t('直接推导', 'Direct inferences'), distinct(understanding?.inferences)],
    [t('业务概念', 'Business concepts'), distinct(understanding?.concepts)],
  ].filter(([, items]) => items?.length)
  const dispositions = {
    // `given` records a source-backed interpretation. It is not a submitted
    // answer, so keep it distinct from the question card's answer state.
    given: t('AI 据原话推断', 'AI inference from wording'),
    design: t('交由设计', 'For design'),
    outside: t('超出范围', 'Out of scope'),
    deferred: t('暂缓', 'Deferred'),
    unresolved: t('待定', 'Unresolved'),
  }
  const questionStatuses = {
    pending: t('待回答', 'Awaiting answer'),
    processing: t('回答处理中', 'Processing answer'),
    interrupted: t('回答未落实', 'Answer not applied'),
    answered: t('题卡实答', 'Submitted card answer'),
    asked: t('当时已提问', 'Asked during review'),
    unlinked: t('提问未关联', 'Question not linked'),
  }
  const unresolved = understanding?.choices.filter((item) => item.disposition === 'unresolved').length
  return (
    <>
      {(showOriginal || facts.length > 0) && <EvidenceDisclosure label={showOriginal
        ? t('原话与理解依据', 'Request and evidence') : t('理解依据', 'Interpretation evidence')}>
        {showOriginal && <p className={text ? 'ki-quote' : 'ki-soft'}>
          {text || t('未找到对应轮次的原话', 'No linked request on record')}
        </p>}
        {facts.map(([label, items]) => (
          <div key={label} className="ki-evidence-group">
            <b>{label}</b>
            <EvidenceList items={items} />
          </div>
        ))}
      </EvidenceDisclosure>}
      {!!understanding?.choices.length && (
        <EvidenceDisclosure
          label={t('业务选择与去向', 'Choices and status')}
          summary={unresolved ? t(`${unresolved} 项待定`, `${unresolved} unresolved`) : undefined}
        >
          <ul className="ki-evidence-items">
            {understanding.choices.map((item, index) => (
              <li key={index} data-ki-choice={item.disposition}>
                <b>{item.text}</b>
                <div className="ki-choice-status">
                  <small className={item.disposition === 'unresolved' ? 'ki-warning' : undefined}>
                    {questionStatuses[item.status] ?? dispositions[item.disposition] ?? t('去向未记录', 'Status unavailable')}
                  </small>
                  {item.question && (
                    <button
                      type="button"
                      className="ki-qid"
                      aria-label={t(`定位第 ${item.question} 题`, `Go to question ${item.question}`)}
                      onClick={(event) => onQuestion(event.currentTarget, item.question)}
                    >
                      Q{item.question}
                    </button>
                  )}
                </div>
                {item.quote && (
                  <>
                    <small className="ki-evidence-note">
                      {t('可核对原文', 'Verifiable wording')}
                    </small>
                    <blockquote aria-label={t('原话依据', 'Source quote')}>{item.quote}</blockquote>
                  </>
                )}
                {item.reason && item.reason !== item.quote?.trim() && item.reason !== item.text && (
                  <p className="ki-evidence-note">{item.reason}</p>
                )}
              </li>
            ))}
          </ul>
        </EvidenceDisclosure>
      )}
      {knowledge.length > 0 && <>
        <Practices {...{ knowledge, t }} />
        {onKnowledge && <button type="button" className="kw-detail-link" onClick={onKnowledge}>
          {t('查看本轮引用的知识', 'View knowledge for this round')}
        </button>}
      </>}
    </>
  )
}
