import React from 'react'
import { ArrowRight, CaretRight, WarningCircle } from '@phosphor-icons/react'
import './kernel-impact.css'

const Caret = () => <CaretRight size={14} className="ki-chevron" aria-hidden="true" />

function RuleLink({ row, onRule, text, t }) {
  return onRule && row.group && row.id && (
    <button type="button" className="kw-detail-link ki-impact-dsl" onClick={() => onRule(row)}>
      {text ?? t('查看 DSL', 'View DSL')}<ArrowRight size={14} aria-hidden="true" />
    </button>
  )
}

function SourceQuotes({ quotes, t }) {
  return (
    <div className="ki-impact-sources">
      <strong>{t('依据', 'Sources')}</strong>
      {quotes?.length ? [...new Set(quotes)].map((quote) => <blockquote key={quote}>{quote}</blockquote>)
        : <p>{t('来源未记录', 'Source unavailable')}</p>}
    </div>
  )
}

function Disagreement({ issue, onRule, t }) {
  const name = [issue.role || issue.reader, issue.action || issue.name || issue.operation].filter(Boolean).join(' · ')
  return (
    <details className="ki-impact-issue">
      <summary>
        <Caret />
        <span>
          <strong>{issue.authorRead?.title || name || t('规则或记录分歧', 'Rule or record mismatch')}</strong>
          {(issue.expected || issue.actual) && <span className="ki-issue-comparison">
            <span>{t('预期', 'Expected')} <b>{issue.expected || '—'}</b></span>
            <span>{t('实测', 'Observed')} <b>{issue.actual || '—'}</b></span>
          </span>}
          {issue.contentMismatch && <small>{t('记录或字段不同', 'Records or fields differ')}</small>}
          {issue.order && <small>{t('记录顺序不同', 'Record order differs')}</small>}
        </span>
      </summary>
      <div className="ki-impact-detail">
        {issue.authorRead && <p>{name} · {t('同一身份创建并尝试读取', 'Created and read as the same identity')}
          {' '}<code>{issue.authorRead.actor}</code> · #{issue.authorRead.record}
          {' · '}{t(`第 ${issue.authorRead.step} 步创建`, `Created at step ${issue.authorRead.step}`)}</p>}
        {issue.scenario && <p>{t('独立场景', 'Independent case')} <code>{issue.scenario}</code>
          {issue.step != null && ` · ${issue.step === 0 ? t('初始状态', 'Initial state') : t(`第 ${issue.step} 步`, `Step ${issue.step}`)}`}</p>}
        {issue.creator && <p>{t('场景创建者', 'Case creator')} {issue.creator}</p>}
        {issue.record != null && <p>{t('场景记录', 'Case record')} #{issue.record}</p>}
        {issue.unchanged && <p>{t('拒绝后数据保持', 'Data unchanged after denial')}</p>}
        <SourceQuotes quotes={issue.quotes} t={t} />
        <RuleLink row={issue} {...{ onRule, t }} />
      </div>
    </details>
  )
}

export function KernelImpactAttention({ data, onRule, t }) {
  const { journey } = data
  if (!journey) return null
  const { check, start, gaps, state } = journey
  const scope = check?.accessScope
  const warnings = []
  if (state === 'blocked') warnings.push(t('本轮要求尚未落实。可在对话中修改后重试。', 'This request is still open. Edit and retry in the conversation.'))
  else if (data.blocked) warnings.push(t('此前还有未落实的要求。可在对应轮次核对。', 'Earlier requirements are still open. Review their request rounds.'))
  if (data.interrupted) warnings.push(data.failure || t('页面生成中断。', 'Page generation stopped.'))
  if (data.interrupted && data.failure) warnings.push(t('已保留提交内容。可以从对话继续生成。', 'The submission is saved. Resume from the conversation.'))
  if (journey.unlocated) warnings.push(t('部分未落实的要求缺少原话定位。', 'Some open requirements have no linked quotation.'))
  if (start.unreachable.length) warnings.push(t(
    `空库中无法创建第一条${start.unreachable.join('、')}。`,
    `No creation path for ${start.unreachable.join(', ')} in an empty database.`,
  ))
  if (scope && !scope.actual) warnings.push(t('可见范围缺少可关联的实测，修正未采纳。', 'The visibility revision was rejected because the linked observation was unavailable.'))
  const issues = [
    ...(scope?.actual ? [{ ...scope, group: 'queries', id: scope.query }] : []),
    ...(check?.issues ?? []),
  ]
  if (check?.unresolved && !issues.length) warnings.push(t('独立检查发现分歧，具体结果未记录。', 'Independent checks found a mismatch. Details are unavailable.'))
  if (check?.reasonsDiffer && !issues.length) warnings.push(t('拒绝原因不同，具体操作未记录。', 'Denial reasons differ. The specific operations are unavailable.'))
  if (!warnings.length && !gaps.length && !issues.length) return null
  const render = (issue, i) => <Disagreement key={`${issue.scenario}/${issue.step}/${i}`} {...{ issue, t }}
    onRule={data.contract?.[issue.group]?.some(({ id }) => id === issue.id) ? onRule : null} />
  return (
    <section className="ki-impact-attention" aria-label={t('待核对事项', 'Items needing attention')}>
      <h3><WarningCircle size={17} aria-hidden="true" />{t('优先核对', 'Needs attention')}</h3>
      {warnings.map((message) => <p key={message}>{message}</p>)}
      {gaps.map((quote, i) => <blockquote key={i}>{quote}</blockquote>)}
      {issues.slice(0, 1).map(render)}
      {issues.length > 1 && <details className="ki-impact-more">
        <summary><Caret />{t(`其余 ${issues.length - 1} 处分歧`, `${issues.length - 1} more findings`)}</summary>
        {issues.slice(1).map(render)}
      </details>}
    </section>
  )
}

export function KernelImpactRequest({ data, t }) {
  const { journey, origin } = data
  if (!journey) return null
  const { state, questions, understanding } = journey
  const given = understanding?.choices.filter(({ disposition, quote }) => disposition === 'given' && quote) ?? []
  const open = understanding?.choices.filter(({ disposition }) => disposition === 'unresolved') ?? []
  const text = origin?.text
  const showRequest = text && !['answer', 'pending', 'processing', 'interrupted'].includes(state) && !journey.appearance
  const awaiting = state === 'pending'
  const submitted = state === 'processing' || state === 'interrupted'
  return (
    <>
      {!!open.length && !journey.appearance && <section className="ki-impact-open">
        <h3>{t('仍有分歧', 'Open decisions')}</h3>
        <ul>{open.map((item, i) => <li key={i}>{item.text}</li>)}</ul>
      </section>}
      {!!questions.length && <section className="ki-impact-questions" aria-label={t('需求澄清', 'Clarification')}>
        <h3>{awaiting ? t('待回答', 'Awaiting answers') : submitted ? t('已提交的回答', 'Submitted answers')
          : t('问题和实答', 'Questions and answers')}</h3>
        {questions.map((q, i) => <details className="ki-impact-question" key={i}>
          <summary>
            <span>{q.text || t('未关联问题', 'Question unavailable')}</span>
            <b>{q.sameAnswerAs ? t(`同第 ${q.sameAnswerAs} 题实答`, `Same answer as question ${q.sameAnswerAs}`)
              : q.answer || (awaiting ? t('等待提交', 'Awaiting submission') : t('实答未记录', 'No answer recorded'))}</b>
            <Caret />
          </summary>
          <div className="ki-impact-detail">
            {!!q.options.length && <ol>{q.options.map((option, index) => <li key={index}>{option}</li>)}</ol>}
            {q.reason && <p>{q.reason}</p>}
            {q.reference && <p>{t('实践依据', 'Practice')} <code>{q.reference}</code></p>}
          </div>
        </details>)}
      </section>}
      {showRequest && <details className="ki-impact-request">
        <summary><b>{t('本轮要求', 'This request')}</b><span>{text}</span><Caret /></summary>
        <div className="ki-impact-detail">
          <blockquote>{text}</blockquote>
          {!!given.length && <ul>{given.map((choice, i) => <li key={i}>{choice.quote}</li>)}</ul>}
        </div>
      </details>}
    </>
  )
}

function observationText(evidence, t) {
  if (!evidence) return ''
  const { success, visible, empty, denied } = evidence
  return [
    success > 0 && t(`成功 ${success} 次`, `${success} successful`),
    visible > 0 && t(`读到记录 ${visible} 次`, `${visible} nonempty reads`),
    empty > 0 && t(`空结果 ${empty} 次`, `${empty} empty reads`),
    denied > 0 && t(`拒绝 ${denied} 次`, `${denied} denied`),
  ].filter(Boolean).join(' · ')
}

function ImpactRow({ row, questions, onRule, selected, trialObservation, t }) {
  const ref = React.useRef(null)
  React.useEffect(() => { if (selected && ref.current) ref.current.open = true }, [selected])
  const { before, after, expectation, evidence, role, action, subject, kind, access } = row
  const caption = subject && (row.group === 'queries'
    ? t(`${role}查看`, `Read as ${role}`) : row.caption)
  const observation = observationText(evidence, t)
  const status = access ? t('准入未证实', 'Admission unverified')
    : observation ? t('有操作记录', 'Operation logged')
    : expectation ? t('场景预期', 'Expected')
    : t('未测', 'Unmeasured')
  const tone = kind === 'held' ? 'held' : kind === 'rule' ? 'plain' : 'change'
  const linkedTrial = trialObservation && row.entity && trialObservation.target?.entity === row.entity
    ? trialObservation : null
  return (
    <details className="ki-impact-row" ref={ref} data-impact-kind={kind} data-impact-rule={row.id}
      data-kw-focused={selected || undefined}>
      <summary className="ki-impact-columns">
        <span className="ki-impact-action">
          <strong>{subject || action}</strong>
          {caption && <span>{caption}</span>}
          {!subject && role && <span>{role}</span>}
        </span>
        <span className="ki-impact-comparison ki-impact-before" aria-hidden={!before && !expectation?.before || undefined}>
          <span className="ki-impact-cell-name">{t('此前', 'Before')}</span>
          <span>{before || '—'}</span>{expectation?.before && <small>{expectation.before}</small>}
        </span>
        <span className="ki-impact-comparison ki-impact-after" data-tone={tone}>
          <span className="ki-impact-cell-name">{kind === 'held' ? t('保持', 'Retained') : t('本轮', 'This round')}</span>
          <span>{after}</span>
          {expectation?.after && <small>{expectation.after}</small>}
          {row.retained && !expectation?.after && <small>{t('仍需', 'Still requires')} {row.retained}</small>}
          {access?.scope && <small>{access.scope}</small>}
        </span>
        <span className="ki-impact-result" data-unproven={!!access || undefined}>
          <span>{status}{expectation && !observation && <small>{t('未测', 'Unmeasured')}</small>}</span><Caret />
        </span>
      </summary>
      <div className="ki-impact-detail">
        {(row.priorCondition || row.condition || row.summary || before) && (
          <dl className="ki-impact-context">
            {before && <><dt>{t('此前', 'Before')}</dt><dd>{row.priorCondition && <p>{row.priorCondition}</p>}{row.priorResult || before}</dd></>}
            {after && <><dt>{t('本轮', 'This round')}</dt><dd>{row.condition && <p>{row.condition}</p>}{row.result || after}</dd></>}
            {row.summary && <><dt>{t('影响', 'Effect')}</dt><dd>{row.summary}</dd></>}
            {row.retained && <><dt>{t('保持条件', 'Retained condition')}</dt><dd>{row.retained}</dd></>}
          </dl>
        )}
        {access && <div className="ki-impact-case">
          <p>{t('沿用角色编号', 'Same role ID')} <code>{row.id}</code></p>
          <p>{t('需要另行核对谁能进入。', 'Who can enter needs separate verification.')}</p>
          {!!access.reads.length && <ul>
            {access.reads.map((query) => <li key={query.id}>
              <strong>{query.action}</strong> · {query.condition || t('读取规则保持', 'Read rule unchanged')}
              <RuleLink row={query} text={t(`查看「${query.action}」的 DSL`, `View DSL for ${query.action}`)} {...{ onRule, t }} />
            </li>)}
          </ul>}
        </div>}
        {!!expectation?.cases.length && <div className="ki-impact-case">
          {expectation.cases.map(({ stage, id }) => <p key={`${stage}/${id}`}>
            {stage === 'before' ? t('此前场景', 'Initial case') : t('本版场景', 'Current case')} <code>{id}</code>
          </p>)}
          {!observation && <p>{t('逐场景实测未记录', 'No linked observation for these cases')}</p>}
        </div>}
        {observation && <p>{t('该身份与操作的独立记录', 'Independent observations for this role and operation')} · {observation}</p>}
        {linkedTrial && <p className="ki-impact-trial-link">
          {t(`本版试用已核对记录 #${linkedTrial.target.id}`, `This version checked record #${linkedTrial.target.id} in trial`)}
          {linkedTrial.staleAfterWrite && t(' · 核对后有新操作，建议再次核对', ' · Trial changed after check; check again')}
        </p>}
        {row.answers?.map((number) => questions[number - 1]?.answer && (
          <p key={number}><b>{t('实际回答', 'Submitted answer')}</b> {questions[number - 1].answer}</p>
        ))}
        <SourceQuotes quotes={row.quotes} t={t} />
        <RuleLink {...{ row, onRule, t }} />
      </div>
    </details>
  )
}

export function KernelImpact({ data, selection, onRule, trialObservation, t }) {
  const rows = data.impact ?? []
  const initial = rows.every(({ kind }) => kind === 'rule')
  const unresolved = data.journey?.check?.unresolved || data.journey?.check?.accessScope
  const visibleCount = unresolved ? 3 : initial ? 4 : 5
  const match = rows.find((row) => selection?.kind === row.group && selection?.id === row.id)
  const hidden = rows.slice(visibleCount)
  const hiddenMatch = match && hidden.includes(match)
  const more = React.useRef(null)
  React.useEffect(() => { if (hiddenMatch && more.current) more.current.open = true }, [hiddenMatch])
  const record = data.referencedRecordId
  const sameRecordObservation = record != null && trialObservation?.target?.id === record ? trialObservation : null
  const otherRecordObservation = record != null && trialObservation?.target?.id != null &&
    trialObservation.target.id !== record ? trialObservation : null
  if (!rows.length && !record) return null
  const render = (row) => <ImpactRow key={row.key} selected={match === row}
    questions={data.journey.questions} {...{ row, onRule, trialObservation, t }} />
  return (
    <section className="ki-impact" data-impact-initial={initial || undefined} aria-label={t('业务影响', 'Business impact')}>
      {!!rows.length && <h3>{initial ? t('本版业务规则', 'Rules in this version')
        : t('改动与保持', 'Changes and retained rules')}</h3>}
      {record && <p className="ki-impact-reference">
        <strong>{t(`本轮引用 #${record}`, `Referenced this round #${record}`)}</strong>
        <span>{sameRecordObservation
          ? sameRecordObservation.staleAfterWrite
            ? t('原型可按身份核对该记录 · 核对后有新写入，建议再次核对', 'Check visibility by identity in the prototype · Trial changed after check; check again')
            : t('原型可按身份核对该记录 · 已在下方关联本次试用读回', 'Check visibility by identity in the prototype · Linked to trial readback below')
          : otherRecordObservation
            ? t(`原型可按身份核对该记录（下方试读为 #${otherRecordObservation.target.id}，非本轮引用）`,
              `Check visibility by identity in the prototype (trial readback below is for #${otherRecordObservation.target.id}, not this reference)`)
            : t('原型可按身份核对该记录', 'Check visibility by identity in the prototype')}</span>
      </p>}
      {!!rows.length && <div className="ki-impact-columns ki-impact-headings" aria-hidden="true">
        <span>{t('操作与身份', 'Action and role')}</span><span className="ki-impact-before">{t('此前', 'Before')}</span>
        <span>{data.preview ? t('预览', 'Preview') : t('本版', 'This version')}</span><span>{t('核对', 'Evidence')}</span>
      </div>}
      {rows.slice(0, visibleCount).map(render)}
      {!!hidden.length && <details className="ki-impact-more" ref={more}>
        <summary><Caret />{t(`其余 ${hidden.length} 条规则`, `${hidden.length} more rules`)}</summary>
        {hidden.map(render)}
      </details>}
    </section>
  )
}
