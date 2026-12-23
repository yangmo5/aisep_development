import React, { Fragment } from 'react'
import {
  CaretRight,
  CaretDown,
  ArrowRight,
  ChatCircleText,
  CheckCircle,
  ClipboardText,
  Code,
  Monitor,
  Question,
  GitBranch,
  ListChecks,
  WarningCircle,
} from '@phosphor-icons/react'
import { inspectKernel, onlyRejections } from './kernel-inspector.mjs'
import { ACCESS_SCOPE_CONFLICT } from './kernel-access-scope.mjs'
import { DesignGuidance, ProductDesign, VisualMeasurements, layoutSummary } from './ProductDesign.jsx'
import { RequestEvidence, RequestOverview } from './RequestEvidence.jsx'
import './kernel-inspector.css'

const caret = <CaretRight size={13} className="ki-chevron" />
const number = (n) => n.toLocaleString('en-US')
const plural = (n, one, many = one + 's') => n === 1 ? one : many
const questionSelector = (n) => `[data-ki-question="${n}"]`
function focusJourneyItem(button, selector) {
  const item = button.closest('.ki-journey')?.querySelector(selector)
  if (!item) return
  if (item.tabIndex < 0) item.setAttribute('tabindex', '-1')
  item.focus({ preventScroll: true })
  item.scrollIntoView({ block: 'nearest' })
}
function roundTitle({ state, version, appearance, questions }, index, t) {
  const v = version == null ? '' : ` V${version}`
  const titleState = appearance && ['current', 'history'].includes(state) ? 'appearance' : state
  const status = {
    current: (version === 1 ? t('首版', 'First version') : t('已采用', 'Adopted')) + v,
    history: t('历史版', 'History') + v,
    appearance: t('已采用界面调整', 'UI applied') + v,
    preview: appearance ? t('界面预览', 'UI preview') : t('改动预览', 'Preview'),
    inactive: t('未采用的预览', 'Inactive preview'),
    pending: t('待回答', 'Awaiting answers'),
    processing: t('处理中', 'Processing'),
    interrupted: t('页面中断', 'UI interrupted'),
    blocked: t('未落实', 'Not applied'),
    unlinked: t('未关联版本', 'Unlinked'),
  }
  const count = questions
    ? t(`澄清 ${questions} 题`, `${questions} ${questions === 1 ? 'question' : 'questions'}`)
    : ''
  return [t(`第 ${index + 1} 轮`, `Round ${index + 1}`), count, status[titleState]]
    .filter(Boolean)
    .join(' · ')
}
function InitialBrief({ text, t }) {
  // Show the first complete observation even when the full draft is folded.
  // The model supplies plain business text, never HTML or UI commands.
  const cut = text.match(/^.+?(?:[。！？\n]|[.!?](?=\s|$))/u)?.[0].length
  const lead = cut && text.length > 120 ? text.slice(0, cut).trim() : text
  const more = text.slice(lead.length).trim()
  return (
    <div className="ki-brief">
      <div className="ki-flex">
        <strong>{t('首轮理解', 'Initial understanding')}</strong>
        <small>{t('AI 草案', 'AI draft')}</small>
      </div>
      <p>{lead}</p>
      {more && (
        <details>
          <summary>{caret}{t('查看其余内容', 'More from this draft')}</summary>
          <p>{more}</p>
        </details>
      )}
    </div>
  )
}
function Questions({ journey, focus, toggle, t }) {
  const { questions, impacts, state } = journey
  return (
    <li data-ki-stage="clarify">
      <h4>{t('需求澄清', 'Clarification')}</h4>
      {questions.length === 0 && <p>{t('未记录具体问题。', 'Question text unavailable.')}</p>}
      {questions.map((q, i) => {
        const n = i + 1
        const count = impacts.filter((rule) => rule.answers.includes(n)).length
        const advice = q.practice ? t('推荐', 'Recommended') : t('AI 建议', 'AI suggestion')
        const pending = state === 'pending'
        return (
          <div
            key={i}
            data-ki-question={n}
            className={`ki-question${focus === n ? ' ki-selected' : ''}`}
            role="group"
            aria-label={t(`第 ${n} 题`, `Question ${n}`)}
          >
            <div className="ki-qhead">
              <span className="ki-qid">Q{n}</span>
              <b>{q.text || t('未关联问题', 'Question unavailable')}</b>
              {!!count && (
                <button
                  type="button"
                  className="ki-trace"
                  aria-pressed={focus === n}
                  aria-label={t(
                    `查看引用回答 ${n} 的 ${count} 项规则`,
                    `Show ${count} ${plural(count, 'rule')} citing answer ${n}`,
                  )}
                  onClick={() => toggle(n)}
                >
                  {t(`${count} 项规则`, `${count} ${plural(count, 'rule')}`)}
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
            {q.reference && (
              <p className="ki-reference">
                <span>{t('实践依据', 'Practice')}</span>
                <code>{q.reference}</code>
              </p>
            )}
            {q.answer ? (
              <p className="ki-response">
                <span>{t('回答', 'Answer')}</span>
                {q.answer}
                {q.match != null && (
                  <small>
                    {q.match && q.recommended
                      ? q.match === q.recommended
                        ? t('与建议一致', 'Matches suggestion')
                        : t('选择了其他方案', 'Different option')
                      : q.match
                        ? t(`与选项 ${q.match} 一致`, `Matches option ${q.match}`)
                        : t('选项外回答', 'Custom answer')}
                  </small>
                )}
              </p>
            ) : pending && q.reason ? (
              <p className="ki-reason">{q.reason}</p>
            ) : (
              <span className="ki-soft">
                {pending
                  ? t('尚未提交', 'Not submitted')
                  : state === 'processing'
                    ? t('正在处理', 'Processing')
                    : t('未记录对应回答', 'Answer unavailable')}
              </span>
            )}
            {q.options.length > 0 && (
              <details>
                <summary>
                  {caret}
                  {pending
                    ? t('查看选项', 'View options')
                    : t('当时提供的选择', 'Options presented')}
                </summary>
                <ol>
                  {q.options.map((option, j) => (
                    <li key={j}>
                      {option}
                      {q.recommended === j + 1 && (
                        <small>
                          {' '}
                          · {advice}
                          {!pending && q.reason && ` · ${q.reason}`}
                        </small>
                      )}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        )
      })}
    </li>
  )
}

// Show a cross-role overview. A focused answer always lists all its citations.
function Impacts({ journey, focus, toggle, versionRules, selection, onRule, t }) {
  const { impacts, answered, state, goal, appearance, gaps } = journey
  const relevant = focus ? impacts.filter((rule) => rule.answers.includes(focus)) : impacts
  const main = []
  const picked = new Set()
  const roles = new Set()
  const actions = new Set()
  const selected = (item) => selection?.kind === item.group && selection?.id === item.id && !!item.id
  const take = (item) => {
    if (picked.has(item) || (!focus && main.length >= 4)) return
    picked.add(item)
    main.push(item)
    roles.add(item.role)
    actions.add(item.action)
  }
  // The first view should explain the whole business change. Give each role a
  // place before filling the remaining slots with distinct operations.
  if (!focus) {
    for (const item of relevant) if (selected(item)) take(item)
    for (const item of relevant) if (!roles.has(item.role)) take(item)
    for (const item of relevant) if (!actions.has(item.action)) take(item)
  }
  for (const item of relevant) take(item)
  const rest = relevant.filter((item) => !picked.has(item))
  const summarize = (item, i) => (
    <div key={i} className="ki-effect" data-kw-focused={selected(item) || undefined}>
      <b title={item.shared ? item.action : undefined}>
        {item.role}
        {!item.shared && ` · ${item.action}`}
      </b>
      <span>
        {item.kind === 'changed' && <em>{t('修改', 'Updated')}</em>}
        {item.kind === 'added' && <em>{t('新增', 'Added')}</em>}
        {item.kind === 'removed' && <em>{t('移除', 'Removed')}</em>}
        {focus && item.condition && item.kind !== 'changed'
          ? [item.condition, item.result].filter(Boolean).join(' → ')
          : item.summary}
        {!!focus && item.known != null && (
          <small className="ki-verdict">
            {t('独立检查', 'Independent checks')} · <Evidence row={item} known={item.known} t={t} />
          </small>
        )}
      </span>
      {!!item.answers.length && (
        <span className="ki-sources">
          {item.answers.map((n) => (
            <button
              type="button"
              key={n}
              className="ki-qid"
              aria-label={t(`定位引用回答 ${n} 的题卡`, `Go to the question for cited answer ${n}`)}
              onClick={(event) => focusJourneyItem(event.currentTarget, questionSelector(n))}
            >
              Q{n}
            </button>
          ))}
        </span>
      )}
      {onRule && item.id && item.kind !== 'removed' && (
        <button type="button" className="kw-detail-link" onClick={() => onRule(item)}>
          {t('查看 DSL', 'View DSL')}<ArrowRight size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  )
  return (
    <li data-ki-stage="rules">
      <h4>
        {versionRules
          ? t('本版规则', 'Rules for this version')
          : answered
            ? t('提交回答后', 'After answers')
            : t('本轮理解', 'Interpretation')}
      </h4>
      {goal && <p className="ki-goal">{goal}</p>}
      {appearance ? (
        <p>
          {t(
            '沿用已有业务规则，只调整界面。',
            'Existing business rules were retained for a UI-only edit.',
          )}
        </p>
      ) : state === 'blocked' ? (
        <p className="ki-warning">
          {t('未落实', 'Not applied')}
          {gaps.length ? ` · ${gaps.join(' / ')}` : ''}
        </p>
      ) : state === 'inactive' ? (
        <p>
          {t(
            '本轮预览未采用，未关联可查看的规则快照。',
            'No retained rule snapshot for this inactive preview.',
          )}
        </p>
      ) : !impacts.length ? (
        <p>{t('未记录可对照的角色操作变化。', 'No comparable role changes recorded.')}</p>
      ) : (
        <>
          {!!focus && (
            <div className="ki-filter" role="status">
              {t(`引用回答 ${focus} 的规则`, `Rules citing answer ${focus}`)}
              <button type="button" onClick={(event) => {
                toggle(focus)
                focusJourneyItem(event.currentTarget, `${questionSelector(focus)} .ki-trace`)
              }}>
                {t('显示全部', 'Show all')}
              </button>
            </div>
          )}
          <div className="ki-effects">{main.map(summarize)}</div>
          {!!rest.length && (
            <details>
              <summary>
                {caret}
                {t(`另有 ${rest.length} 项规则`, `${rest.length} more ${plural(rest.length, 'rule')}`)}
              </summary>
              <div className="ki-effects">{rest.map(summarize)}</div>
            </details>
          )}
          {!focus &&
            answered &&
            (impacts.some((r) => r.combined) ? (
              <small>
                {t(
                  '本轮有规则引用合并回答，无法逐题对应。',
                  'Some rules cite combined answers and cannot be linked individually.',
                )}
              </small>
            ) : (
              journey.questions.some(
                (q, i) => q.answer && !impacts.some((r) => r.answers.includes(i + 1)),
              ) && (
                <small>
                  {t(
                    '部分回答未能逐题对应，以上按本版规则列出。',
                    'Some answers have no individual citation. Effects are shown for the version.',
                  )}
                </small>
              )
            ))}
        </>
      )}
    </li>
  )
}
function JourneyOutcome({ journey, hasVersion, t }) {
  const { check, correction, page, state, resumed, appearance } = journey
  const pages = {
    reuse: t('复用上版界面，初始化检查通过', 'Previous UI reused. Startup checks passed.'),
    generated: t('生成界面，初始化检查通过', 'UI generated. Startup checks passed.'),
    revised: t('修正界面后，初始化检查通过', 'UI revised. Startup checks passed.'),
    checked: t('页面初始化检查通过', 'UI startup checks passed'),
    unknown: t('未记录页面检查结果', 'No UI result recorded'),
  }
  const status = check?.unresolved
    ? t('存在规则分歧', 'Rule mismatch')
    : check?.reasonsDiffer
      ? t('拒绝原因有差异', 'Denial reasons differ')
      : check?.accessScope
        ? t('可见范围待核对', 'Visibility scope needs review')
        : check?.passed
          ? t('场景符合预期', 'Scenarios matched')
          : t('未记录完整结论', 'No complete result')
  return (
    <>
      {resumed && (
        <p>
          {t(
            '沿用已检查的规则，本次继续生成页面。',
            'Previously checked rules were reused to resume the UI.',
          )}
        </p>
      )}
      {resumed && journey.failures.length > 0 && (
        <details>
          <summary>{caret}{t('续画前的中断记录', 'Previous page failures')}</summary>
          {journey.failures.map((failure, i) => <p key={i}>{failure}</p>)}
        </details>
      )}
      {!appearance && (
        <p className={check?.unresolved || check?.reasonsDiffer || check?.accessScope ? 'ki-warning' : ''}>
          {resumed ? t('沿用独立检查', 'Prior checks') : t('独立检查', 'Independent checks')}
          {correction && check?.count && ` ${correction.count} →`}
          {check?.count && ` ${check.count}`} · {status}
        </p>
      )}
      {!appearance && journey.start.seeded != null && journey.start.emptyWrites != null && (
        <p className="ki-soft">
          {t(
            `独立场景中，预置数据 ${journey.start.seeded} 项，成功完成空库写入 ${journey.start.emptyWrites} 项。`,
            `Independent cases with preloaded data ${journey.start.seeded} · successful writes starting empty ${journey.start.emptyWrites}.`,
          )}
        </p>
      )}
      {!!correction?.disputed.length && (
        <p>
          {t('首次分歧', 'Initial mismatch')} · {correction.disputed[0]}
        </p>
      )}
      {correction?.disputed.length > 1 && (
        <details>
          <summary>
            {caret}
            {t(
              `其他 ${correction.disputed.length - 1} 处分歧`,
              `${correction.disputed.length - 1} more ${plural(correction.disputed.length - 1, 'difference')}`,
            )}
          </summary>
          {correction.disputed.slice(1).map((d, i) => (
            <p key={i}>{d}</p>
          ))}
        </details>
      )}
      {!hasVersion && check?.accessScope ? (
        <AccessScopeDifference scope={check.accessScope} t={t} />
      ) : journey.revisionRejected ? (
        <p className="ki-warning">
          {t('修正未被采纳，保留原规则。', 'Revision rejected. Original rules retained.')}
        </p>
      ) : correction?.changed.length ? (
        <p>
          {t('修正规则', 'Revised rules')} · {correction.changed.join(' / ')}
        </p>
      ) : (
        journey.revisedRules && (
          <p>
            {t(
              '尝试过规则修正，未记录具体差异。',
              'Rule revision attempted. No specific change recorded.',
            )}
          </p>
        )
      )}
      {journey.revisedChecks && (
        <p>{t('重新生成过独立检查。', 'Independent checks were regenerated.')}</p>
      )}
      <p data-ki-stage="prototype">
        {pages[page]}
        {state === 'preview' && t(' · 等待采用', ' · Awaiting adoption')}
      </p>
    </>
  )
}
function Journey({ data, choose, t, onShowTrial, selection, onRule, onKnowledge }) {
  const { journey, rounds, round, origin } = data
  const [focus, setFocus] = React.useState(0)
  const toggle = (n) => setFocus((current) => (current === n ? 0 : n))
  if (!journey) return null
  const waiting = ['pending', 'processing', 'interrupted'].includes(journey.state)
  const { productDraft, brief, removed, understanding, knowledge, visualReview } = journey
  const hasDesign = !!productDraft || removed.length > 0
  const hasEvidence = !!(understanding || knowledge.length || visualReview)
  const layout = layoutSummary(visualReview)
  const showOutcome = !waiting && journey.state !== 'blocked'
  return (
    <section className="ki-journey" aria-label={t('从需求到结果', 'Request to result')}>
      <div className="ki-flex">
        <h3>{t('从需求到结果', 'Request to result')}</h3>
        <div className="ki-round">
          <select
            aria-label={t('查看需求轮次', 'Inspect request round')}
            value={round}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {rounds.map((entry, i) => (
              <option key={i} value={i}>
                {roundTitle(entry, i, t)}
              </option>
            ))}
          </select>
          <CaretDown size={14} weight="bold" aria-hidden="true" />
        </div>
      </div>
      {round !== rounds.length - 1 && (
        <small>
          {t(
            '只读查看本轮，试用页面保持不变。',
            'Read only. The trial stays on its active version.',
          )}
        </small>
      )}
      <ProcessRail {...{ data, hasDesign, hasEvidence, layout, t, onShowTrial }} />
      {journey.stepPresentationOnly && !journey.appearance && (
        <p className="ki-soft">
          {t(
            '最后一步是界面调整，当前预览或工作版仍包含本轮累计的业务改动。',
            'The last step is a UI adjustment. The current preview or working version still includes the business changes accumulated in this round.',
          )}
        </p>
      )}
      {!!journey.start.unreachable.length && (
        <div className="ki-alert">
          {t(
            `从空库开始时，无法创建「${journey.start.unreachable.join('、')}」的第一条记录。预置数据的检查无法覆盖这一步。`,
            `No creation path for ${journey.start.unreachable.join(', ')} in an empty database. Seeded checks cannot cover this step.`,
          )}
        </div>
      )}
      <ol className="ki-path" key={round} aria-label={roundTitle(rounds[round], round, t)}>
        <li data-ki-stage="request">
          <RequestOverview text={origin?.text} answers={origin?.answers} t={t} />
          {hasEvidence ? (
            <>
              <RequestEvidence
                text={origin?.text}
                showOriginal={false}
                {...{ understanding, knowledge, t }}
                onQuestion={(button, n) => focusJourneyItem(button, questionSelector(n))}
                onKnowledge={onKnowledge}
              />
              <DesignGuidance suggestions={understanding?.suggestions} review={visualReview} t={t}>
                {(hasDesign || brief) && <ProductDesign {...{ productDraft, brief, removed, t }} />}
              </DesignGuidance>
            </>
          ) : (
            <>
              {hasDesign ? (
                <ProductDesign {...{ productDraft, brief, removed, t }} />
              ) : (
                brief && <InitialBrief text={brief} t={t} />
              )}
            </>
          )}
        </li>
        {(journey.hasCard || !!journey.questions.length) && (
          <Questions {...{ journey, focus, toggle, t }} />
        )}
        {journey.state === 'processing' && (
          <li data-ki-stage="working" className="ki-working" aria-live="polite">
            <h4>
              {journey.answered
                ? t('回答已提交', 'Answers submitted')
                : t('需求已提交', 'Request submitted')}
            </h4>
            <p>{data.active.at(-1)?.name || t('正在连接内核', 'Connecting to the kernel')}</p>
          </li>
        )}
        {!waiting && (
          <Impacts
            {...{ journey, focus, toggle, t, selection, onRule }}
            versionRules={(hasDesign || hasEvidence) && !!data.contract}
          />
        )}
        {(showOutcome || layout) && (
          <li data-ki-stage="checks">
            <h4>{t('核对与页面', 'Checks and page')}</h4>
            {showOutcome && <JourneyOutcome {...{ journey, t }} hasVersion={!!data.contract} />}
            {layout ? (
              <VisualMeasurements layout={layout} t={t} />
            ) : (hasEvidence || journey.page !== 'unknown') && (
              <p className="ki-soft">{t('本轮未记录布局测量。', 'No layout measurements recorded for this round.')}</p>
            )}
          </li>
        )}
      </ol>
    </section>
  )
}
const processGroups = {
  productDraft: 'request',
  productReview: 'request',
  intake: 'clarify',
  feedback: 'clarify',
  advice: 'clarify',
  clarify: 'clarify',
  draft: 'rules',
  reviseRules: 'rules',
  independent: 'checks',
  reviseChecks: 'checks',
  resumeView: 'prototype',
  drawing: 'prototype',
  reviseView: 'prototype',
  inspectView: 'prototype',
  install: 'prototype',
  preview: 'prototype',
}
// The rail summarizes the selected round, never the state of a newer version.
// An event records work in progress. Only its persisted result establishes success.
function ProcessRail({ data, hasDesign, hasEvidence, layout, t, onShowTrial }) {
  const { journey: j, stage, origin } = data
  const processing = j.state === 'processing'
  const waiting = j.state === 'pending'
  const suspended = j.state === 'interrupted'
  const blocked = j.state === 'blocked'
  const activeGroup = processing && processGroups[stage]
  const recorded = !waiting && !processing && !suspended
  const ruleIssue = j.check?.unresolved || j.check?.reasonsDiffer || j.check?.accessScope || j.start.unreachable.length
  const layoutIssue = layout?.issues || layout?.incomplete
  const answered = j.questions.filter((q) => q.answer).length
  const card = j.hasCard || j.questions.length > 0
  const page = j.page !== 'unknown'
  const canOpen = data.livePage && onShowTrial
  const pending = waiting || processing ? t('待处理', 'Pending') : t('未记录', 'Unknown')
  const progress = (group) =>
    processing && data.active.some(({ key }) => processGroups[key] === group)
      ? t('已记录', 'Recorded')
      : pending
  const amount = j.impacts.length
  const changed = data.preview || data.version > 1
  function checkSummary() {
    if (ruleIssue && j.check?.count) return j.check.count
    if (layout?.issues) return t(`${layout.issues} 项界面问题`, `${layout.issues} UI ${plural(layout.issues, 'issue')}`)
    if (layout?.incomplete) return layout.measured ? t('测量受限', 'Partial') : t('无完整结果', 'Incomplete')
    if (j.check?.count) return j.check.count
    if (layout) return t(`${layout.measured} 个尺寸实测`, `${layout.measured} ${plural(layout.measured, 'size')} measured`)
    if (j.appearance) return t('沿用', 'Reused')
    return suspended && data.failure ? t('已保留', 'Retained') : progress('checks')
  }
  const links = [
    [
      'request',
      ChatCircleText,
      t('需求', 'Request'),
      hasDesign
        ? t('产品设计', 'Design')
        : hasEvidence
          ? t('理解依据', 'Evidence')
          : j.brief
            ? t('初步理解', 'Draft')
            : origin?.text
              ? t('原话', 'Original')
              : t('未关联', 'Unlinked'),
      origin?.text && 'done',
      'request',
    ],
    [
      'clarify',
      Question,
      t('澄清', 'Clarify'),
      card
        ? t(`${answered}/${j.questions.length} 题`, `${answered}/${j.questions.length}`)
        : processing && (!activeGroup || activeGroup === 'request' || activeGroup === 'clarify')
          ? pending
          : t('无提问', 'No questions'),
      waiting ? 'active' : card && answered && answered === j.questions.length ? 'done' : '',
      card && 'clarify',
    ],
    [
      'rules',
      GitBranch,
      t('规则', 'Rules'),
      blocked
        ? t('未落实', 'Blocked')
        : j.appearance
          ? t('沿用', 'Reused')
          : data.contract
            ? t(`${amount} 项${changed ? '变化' : ''}`, `${amount} ${plural(amount, changed ? 'change' : 'item')}`)
            : suspended && data.failure
              ? t('已保留', 'Retained')
              : progress('rules'),
      blocked ? 'warning' : data.contract || (suspended && data.failure) ? 'done' : '',
      recorded && 'rules',
    ],
    [
      'checks',
      ruleIssue || layoutIssue ? WarningCircle : CheckCircle,
      t('检查', 'Checks'),
      checkSummary(),
      ruleIssue || layoutIssue ? 'warning' : j.check?.count && j.check.passed ? 'done' : '',
      (layout || (recorded && !blocked)) && 'checks',
    ],
    [
      'prototype',
      Monitor,
      t('原型', 'Prototype'),
      suspended
        ? t('中断', 'Interrupted')
        : canOpen
          ? t('打开试用', 'Open')
          : page
            ? t('已检查', 'Checked')
            : progress('prototype'),
      suspended ? 'warning' : page ? 'done' : '',
      recorded && !blocked && 'prototype',
    ],
  ]
  return (
    <nav className="ki-pipeline" aria-label={t('系统处理路径', 'System processing path')}>
      {links.map(([key, Icon, label, detail, tone, target], i) => {
        const active = activeGroup === key && !(key === 'clarify' && answered)
        const meta = active ? t('处理中', 'Running') : detail
        const anchor = active ? 'working' : target
        const open = key === 'prototype' && canOpen
        const jump = (e) => {
          if (open) return onShowTrial()
          focusJourneyItem(e.currentTarget, `[data-ki-stage="${anchor}"]`)
        }
        return (
          <Fragment key={key}>
            {!!i && <ArrowRight size={14} className="ki-link" aria-hidden="true" />}
            <button
              type="button"
              className={`ki-pipeline-step is-${active ? 'active' : tone || 'idle'}`}
              disabled={!open && !anchor}
              aria-label={`${label} · ${meta}`}
              onClick={jump}
            >
              <Icon size={18} weight="duotone" aria-hidden="true" />
              <b>{label}</b>
              <small>{meta}</small>
            </button>
          </Fragment>
        )
      })}
    </nav>
  )
}

function Activity({ steps, usage, duration, running = false, label, t }) {
  const mode =
    usage?.mode === 'live'
      ? t('真实调用', 'Live')
      : usage?.mode === 'simulated'
        ? t('模拟', 'Simulated')
        : t('模式未知', 'Unknown mode')
  return (
    <details className="ki-activity" open={running || undefined}>
      <summary>
        {caret}
        <b>{label || (running ? t('当前处理', 'In progress') : t('关联轮次', 'Linked turn'))}</b>
        {duration && <span>{t('本次用时', 'Total elapsed')} {duration}</span>}
        {usage ? (
          <>
            <span>
              {mode} · {t(`${usage.calls} 次调用`, `${usage.calls} ${plural(usage.calls, 'call')}`)}
            </span>
            {usage.retries != null && (
              <span>{t(`含 ${usage.retries} 次重试`, `${usage.retries} ${plural(usage.retries, 'retry', 'retries')} included`)}</span>
            )}
            {usage.tokens != null && (
              <span>
                {usage.unknown !== 0 ? t('已知 ', 'Known ') : ''}
                {number(usage.tokens)} tokens
              </span>
            )}
            {usage.unknown > 0 ? (
              <span className="ki-warning">
                {t(`${usage.unknown} 次用量未知`, `${usage.unknown} with unknown usage`)}
              </span>
            ) : (
              usage.tokens == null && <span>{t('用量未知', 'Usage unknown')}</span>
            )}
          </>
        ) : (
          <span className="ki-soft">
            {running ? steps.at(-1)?.name : t('用量未知', 'Usage unknown')}
          </span>
        )}
      </summary>
      {!!steps?.length && (
        <ol>
          {steps.map((s, i) => (
            <li key={i}>
              {s.time && <time dateTime={s.at}>{s.time}</time>}
              {s.name}
              {s.effort && (
                <code title={t('推理档位', 'Reasoning effort')} className="ki-effort">
                  {s.effort}
                </code>
              )}
            </li>
          ))}
        </ol>
      )}
    </details>
  )
}
function AccessScopeDifference({ scope, t }) {
  const { name, query, scenario, step, record, creator, creators, reader, expected, actual, questions } = scope
  const location = [name, query !== name && query, scenario, step != null && t(`第 ${step} 步`, `Step ${step}`)]
    .filter(Boolean).join(' · ')
  const creatorText = creators?.length > 1
    ? t(`场景创建者 ${creators.map((item) => `${item.id} · ${item.label}`).join('、')}`,
      `Scenario creators ${creators.map((item) => `${item.id} · ${item.label}`).join(', ')}`)
    : creator && t(`场景创建者 ${creator}`, `Scenario creator ${creator}`)
  const subjects = [
    record && t(`记录 #${record}`, `Record #${record}`),
    creatorText,
    reader && (actual ? t(`实测查询者 ${reader}`, `Observed reader ${reader}`) : t(`场景查询者 ${reader}`, `Scenario reader ${reader}`)),
  ].filter(Boolean).join(' · ')
  const comparison = [
    expected && t(`独立预期 ${expected}`, `Independent expectation ${expected}`),
    actual && t(`观察结果 ${actual}`, `Observed result ${actual}`),
  ].filter(Boolean).join(' · ')
  const direction = {
    widened: t('拟扩大可见范围', 'Proposed broader visibility'),
    narrowed: t('拟缩小可见范围', 'Proposed narrower visibility'),
    changed: t('拟调整可见范围', 'Proposed visibility change'),
  }[scope.direction]
  const reason = scope.code === ACCESS_SCOPE_CONFLICT
    ? t('这项调整与已有业务依据冲突，修正未采纳。', 'The proposed change conflicts with the recorded requirements, so the revision was rejected.')
    : t('已有依据不足以支持这项可见范围调整，修正未采纳。', 'The available evidence does not establish the proposed visibility scope, so the revision was rejected.')
  return (
    <>
      {location && <p><b>{location}</b></p>}
      {subjects && <p>{subjects}</p>}
      {questions.map((question, i) => (
        <p key={i}>{t('相关问题', 'Related question')} · {question}</p>
      ))}
      {comparison && <p>{comparison}</p>}
      <p>{direction && `${direction} · `}{reason} <code>{scope.code}</code></p>
    </>
  )
}
function Status({ data, t }) {
  const { check, missing } = data
  const bad = check.unresolved || check.reasonsDiffer || !!check.accessScope
  const Icon = bad ? WarningCircle : check.passed ? CheckCircle : ListChecks
  return (
    <section className="ki-block">
      <div className="ki-flex">
        <Icon
          size={18}
          weight={bad || check.passed ? 'fill' : 'regular'}
          className={bad ? 'ki-warning' : check.passed ? 'ki-check' : ''}
        />
        <h3>{t('独立检查', 'Independent checks')}</h3>
        {check.count && <b>{check.count}</b>}
        {check.unresolved && <b className="ki-warning">{t('存在规则分歧', 'Rule mismatch')}</b>}
        {!check.unresolved && check.accessScope && (
          <b className="ki-warning">{t('可见范围待核对', 'Visibility scope needs review')}</b>
        )}
        {check.reasonsDiffer && (
          <b className="ki-warning">{t('拒绝原因有差异', 'Denial reasons differ')}</b>
        )}
        {!bad &&
          (check.passed ? (
            <span className="ki-check">{t('场景符合预期', 'Scenarios matched')}</span>
          ) : (
            <span className="ki-soft">{t('未记录完整结论', 'No complete result')}</span>
          ))}
      </div>
      <div className="ki-flags">
        <span>
          {missing == null
            ? t('未记录逐项覆盖', 'No action coverage recorded')
            : missing
              ? t(
                  `${missing} 项角色操作未在通过场景中核对`,
                  `${missing} role ${plural(missing, 'action')} absent from passing scenarios`,
                )
              : t('各角色操作都有对应场景', 'Each role action has a matching case')}
        </span>
        <small>
          {t('核对场景不等于确认全部需求。', 'Scenario checks do not establish full coverage.')}
        </small>
        {!!data.deniedOnly && (
          <span className="ki-warning">
            {t(`${data.deniedOnly} 项仅有拒绝记录`, `${data.deniedOnly} with denials only`)}
          </span>
        )}
      </div>
      {(check.accessScope || !!check.issues.length) && (
        <div className="ki-alert">
          {check.accessScope && <AccessScopeDifference scope={check.accessScope} t={t} />}
          {check.issues.map((issue, i) => (
            <p key={i}>
              <b>{issue.scenario}</b>{' '}
              {issue.step != null &&
                (issue.step
                  ? t(`第 ${issue.step} 步`, `Step ${issue.step}`)
                  : t('初始状态', 'Initial state'))}{' '}
              {issue.operation} · {t('预期', 'Expected')} {issue.expected} · {t('实际', 'Actual')}{' '}
              {issue.actual}
              {issue.unchanged && t(' · 数据未变', ' · No write')}
              {issue.order && t(' · 排序不同', ' · Different order')}
              {issue.contentMismatch &&
                t(' · 记录或字段内容不同', ' · Different records or field values')}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
function Evidence({ row, known, t }) {
  const a = row.evidence
  if (!a)
    return (
      <span className={known ? 'ki-warning' : 'ki-soft'}>
        {known
          ? t('通过的独立场景中没有对应检查', 'No match in passing independent cases')
          : t('没有逐项记录', 'No action report')}
      </span>
    )
  const parts = []
  if (a.success) parts.push(t(`成功 ${a.success} 次`, `${a.success} succeeded`))
  if (a.visible) parts.push(t(`读到记录 ${a.visible} 次`, `${a.visible} nonempty ${plural(a.visible, 'read')}`))
  if (a.empty) parts.push(t(`读到空结果 ${a.empty} 次`, `${a.empty} empty ${plural(a.empty, 'read')}`))
  if (a.denied) parts.push(t(`拒绝 ${a.denied} 次`, `${a.denied} denied`))
  if (a.unchanged)
    parts.push(t(`拒绝后未写入 ${a.unchanged} 次`, `${a.unchanged} unchanged after denial`))
  if (a.different)
    parts.push(t('不同身份读取同一条结果不同', 'Different readers saw different results'))
  if (a.transition) parts.push(t('同一人前后可见性改变', 'Visibility changed for the same reader'))
  if (a.control) parts.push(t('对照记录未变', 'Control record unchanged'))
  return parts.join(' · ')
}
function Rule({ row, known, selected, onRule, onLocate, t }) {
  const read = row.group === 'queries'
  return (
    <details className="ki-operation" data-kw-focused={selected || undefined}>
      <summary>
        {caret}
        <span className={'ki-type' + (read ? ' ki-read' : '')}>
          {read ? t('读取', 'Read') : t('操作', 'Write')}
        </span>
        <span>
          <b>{row.action}</b>{' '}
          {row.changed && <small className="ki-tag">{t('有变化', 'Changed')}</small>}
        </span>
        <small className={'ki-end' + (!row.evidence && known ? ' ki-warning' : '')}>
          {onlyRejections(row.evidence)
            ? t('仅有拒绝', 'Denials only')
            : row.evidence
              ? t('有核对记录', 'Checked')
              : known
                ? t('未覆盖', 'No match')
                : t('未记录', 'Unknown')}
        </small>
        <span className="ki-preview">
          {row.condition} → {row.result}
        </span>
      </summary>
      <dl className="ki-definition">
        <dt>{t('接口', 'API')}</dt>
        <dd>
          <code>{row.id}</code>
        </dd>
        <dt>{t('条件', 'When')}</dt>
        <dd>{row.condition}</dd>
        <dt>{t('结果', 'Result')}</dt>
        <dd>{row.result}</dd>
        {!!row.details.length && (
          <>
            <dt>{t('约束', 'Limits')}</dt>
            <dd>
              {row.details.map((item, i) => (
                <p key={i}>{item}</p>
              ))}
            </dd>
          </>
        )}
        {row.change && (
          <>
            <dt>{t('变化', 'Change')}</dt>
            <dd>{row.change}</dd>
          </>
        )}
        <dt>{t('依据', 'Source')}</dt>
        <dd className="ki-source">
          {row.quotes.length
            ? row.quotes.map((q, i) => <p key={i}>“{q}”</p>)
            : t('没有关联原话', 'No source linked')}
        </dd>
        <dt>{t('独立检查', 'Evidence')}</dt>
        <dd>
          <Evidence {...{ row, known, t }} />
        </dd>
      </dl>
      {(onRule || onLocate) && <div className="kw-rule-actions">
        {onRule && <button type="button" className="kw-detail-link" onClick={() => onRule(row)}>
          {t('查看 DSL', 'View DSL')}<ArrowRight size={14} aria-hidden="true" />
        </button>}
        {onLocate && <button type="button" className="kw-detail-link" onClick={() => onLocate(row)}>
          {t('在原型定位', 'Locate in prototype')}<ArrowRight size={14} aria-hidden="true" />
        </button>}
      </div>}
    </details>
  )
}
function Schema({ data, t }) {
  return (
    <details className="ki-schema">
      <summary>
        {caret}
        <b>{t('数据结构与整体约束', 'Data and shared constraints')}</b>
      </summary>
      {data.entities.map((entity) => (
        <section key={entity.id}>
          <h4>
            {entity.name} <code>{entity.id}</code>
          </h4>
          <dl className="ki-definition">
            {entity.fields.map((field) => (
              <Fragment key={field.id}>
                <dt>{field.name}</dt>
                <dd>
                  <code>
                    {field.id} · {field.type}
                  </code>
                  {field.required && t(' · 必填', ' · required')}
                  {field.values && <div>{field.values.join(' / ')}</div>}
                </dd>
              </Fragment>
            ))}
          </dl>
        </section>
      ))}
      {data.constraints.map((item) => (
        <section key={item.id}>
          <h4>
            {t('整体约束', 'Constraint')} <code>{item.id}</code>
          </h4>
          <code>{item.expression}</code>
          {item.quotes.map((text, i) => (
            <blockquote key={i}>{text}</blockquote>
          ))}
        </section>
      ))}
    </details>
  )
}
function Changes({ data, t }) {
  const { layout, changes } = data
  const groups = {
    commands: t('命令', 'Command'),
    queries: t('查询', 'Query'),
    roles: t('角色', 'Role'),
    entities: t('实体', 'Entity'),
    invariants: t('约束', 'Invariant'),
    extern: t('扩展', 'Extension'),
  }
  const kinds = {
    added: t('新增', 'Added'),
    removed: t('移除', 'Removed'),
    changed: t('修改', 'Updated'),
  }
  return (
    <>
      {layout && (
        <div className="ki-alert">
          {layout.preserved != null
            ? t(
                `结构变更，副本保留 ${layout.preserved} 条试用记录。`,
                `Changed layout. The copy retained ${layout.preserved} trial rows.`,
              )
            : layout.cleared != null
              ? t(
                  `结构变更，采用后会清空 ${layout.cleared} 条试用记录。`,
                  `Changed layout. Adoption clears ${layout.cleared} trial rows.`,
                )
              : t('结构有变化，未记录保留情况。', 'Layout changed. Retention is unknown.')}
        </div>
      )}
      {!!changes.length && (
        <details className="ki-changes">
          <summary>
            {caret}
            <GitBranch size={15} />
            {t(`规则变化 · ${changes.length} 项`, `Rule changes · ${changes.length}`)}
          </summary>
          {changes.map((c, i) => (
            <p key={i}>
              {kinds[c.kind] ?? c.kind} · {groups[c.group] ?? c.group} <code>{c.id}</code>
            </p>
          ))}
        </details>
      )}
    </>
  )
}
export function KernelInspector({
  kernel,
  turns,
  steps,
  actor,
  submitting,
  flight,
  resume,
  t,
  onShowTrial,
  focus = {},
  navigate,
}) {
  const [choice, setChoice] = React.useState(null)
  const latest = flight?.requestId ?? turns?.at(-1)?.requestId
  const selected =
    choice && choice.session === kernel?.session && choice.latest === latest
      ? choice.round
      : undefined
  const data = React.useMemo(
    () => inspectKernel({ kernel, turns, steps, actor, submitting, flight, resume,
      round: selected, requestId: focus.requestId }, t),
    [kernel, turns, steps, actor, submitting, flight, resume, selected, focus.requestId, t],
  )
  const choose = (round) => {
    setChoice({ round, session: kernel?.session, latest })
    navigate?.('understanding', { requestId: data.rounds[round]?.requestId, kind: undefined,
      id: undefined, path: undefined, file: undefined })
  }
  const jump = (view, row) => navigate?.(view, { requestId: data.requestId, kind: row?.group,
    id: row?.id, path: undefined, file: undefined })
  const canNavigate = !!navigate && !!data.requestId
  const onRule = canNavigate ? (row) => jump('dsl', row) : null
  const selection = !data.missingRequest && focus.requestId === data.requestId ? focus : null
  const historical =
    data.journey?.state === 'history' ||
    (!!data.contract && !data.livePage && !data.preview && data.journey?.state === 'appearance')
  const { contract, version, hash, roles, preview, origin } = data
  const metrics = contract && [
    [contract.roles, t('角色', plural(contract.roles?.length, 'Role'))],
    [contract.entities, t('实体', plural(contract.entities?.length, 'Entity', 'Entities'))],
    [contract.commands, t('命令', plural(contract.commands?.length, 'Command'))],
    [contract.queries, t('查询', plural(contract.queries?.length, 'Query', 'Queries'))],
    [contract.invariants, t('约束', plural(contract.invariants?.length, 'Invariant'))],
    [contract.scenarios, t('自带场景', plural(contract.scenarios?.length, 'Built-in case'))],
  ]
  return (
    <section className="kernel-inspector" aria-label={t('需求理解', 'Requirement understanding')} tabIndex={navigate ? undefined : 0}>
      <header className="ki-title">
        <h2>{t('需求理解', 'Requirement understanding')}</h2>
        {preview && (
          <span className="ki-tag">
            {data.appearance
              ? t('界面预览 · 未采用', 'UI preview · not adopted')
              : t('预览 · 未采用', 'Preview · not adopted')}
          </span>
        )}
        {version != null && (
          <span className="ki-soft">
            {historical ? t('历史只读', 'History · read only') : t('工作版', 'Working')} V{version}
          </span>
        )}
        {!contract && data.journey && data.workingVersion == null && (
          <span className="ki-soft">{t('暂无工作版', 'No working version yet')}</span>
        )}
        {contract?.version && <code>{contract.version}</code>}
      </header>
      {data.missingRequest && <p className="ki-alert" role="status">
        {t('未找到所选轮次的理解记录。下方显示可查的轮次。', 'No understanding record for the selected request. Available rounds appear below.')}
      </p>}
      {data.interrupted && (
        <div className="ki-alert">
          {!data.failure ? t('页面生成中断。', 'Page generation stopped.') : data.journey?.answered
            ? t('下方是上次提交的回答。本轮尚未生成新版本。', 'These are the last submitted answers. No new version was created.')
            : t('下方是上次提交的需求。本轮尚未生成新版本。', 'This is the last submitted request. No new version was created.')}
        </div>
      )}
      {data.blocked && (
        <div className="ki-alert">
          {t(
            '有要求尚未落实，原工作版未被这次要求更新。',
            'An unresolved request has not been applied.',
          )}
        </div>
      )}
      {data.waiting && !data.interrupted && (
        <div className="ki-alert">{t('正在等待澄清回答。', 'Waiting for clarification.')}</div>
      )}
      {!!data.active.length && <Activity steps={data.active} t={t} running />}
      <Journey
        key={`${kernel?.session}-${latest}-${data.round}-${data.journey?.state}`}
        data={data}
        choose={choose}
        t={t}
        onShowTrial={onShowTrial && (() => onShowTrial(data.requestId))}
        selection={selection}
        onRule={onRule}
        onKnowledge={canNavigate && (() => jump('knowledge'))}
      />
      {contract && (
        <div className="ki-metrics">
          {metrics.map(([items, name]) => (
            <span key={name}>
              <b>{items?.length ?? '—'}</b>
              {name}
            </span>
          ))}
        </div>
      )}
      {origin?.clarification && (
        <Activity {...origin.clarification} label={t('需求澄清', 'Clarification')} t={t} />
      )}
      {origin && !data.failure && !(data.journey?.state === 'processing' && flight) && (
        <Activity
          steps={origin.steps}
          usage={origin.usage}
          duration={origin.duration}
          label={origin.clarification && t('提交回答后', 'After answers')}
          t={t}
        />
      )}
      {!contract ? (
        data.journey ? null : data.workingVersion != null ? (
          <p className="ki-soft">
            {t(
              `本轮没有关联工作版。可切换到 V${data.workingVersion} 查看当前规则。`,
              `This round has no linked version. Select V${data.workingVersion} for current rules.`,
            )}
          </p>
        ) : (
          <div className="ki-idle">
            <ClipboardText size={34} />
            <h3>{t('暂无工作版', 'No working version yet')}</h3>
            <p>
              {t(
                '生成原型后，这里会列出内核实际采用的规则。',
                'Rules appear here after a prototype is created.',
              )}
            </p>
          </div>
        )
      ) : (
        <>
          <Changes data={data} t={t} />
          {data.appearance && (
            <p className="ki-soft">
              {t(
                '以下为原业务版的检查记录。',
                'Checks below belong to the underlying business version.',
              )}
            </p>
          )}
          <Status data={data} t={t} />
          <section className="ki-block">
            <div className="ki-flex">
              <h3>{t('按角色查看规则', 'Rules by role')}</h3>
              <small>
                {t('展开查看条件、结果和依据', 'Expand to see conditions, results and sources')}
              </small>
            </div>
            {roles.map((role, i) => (
              <details
                key={data.round + '-' + role.id}
                className={'ki-role' + (role.selected ? ' ki-selected' : '')}
                open={role.selected || (!roles.some((r) => r.selected) && i === 0) || undefined}
              >
                <summary>
                  {caret}
                  <b>{role.name}</b>
                  {role.selected && <span className="ki-tag">{t('试用身份', 'Trial role')}</span>}
                  <small className="ki-end">
                    {t(`${role.rows.length} 项`, `${role.rows.length} ${plural(role.rows.length, 'action')}`)}
                  </small>
                </summary>
                {role.rows.length ? (
                  role.rows.map((row) => (
                    <Rule
                      key={`${row.group}-${row.id}`}
                      t={t}
                      row={row}
                      known={data.missing !== null}
                      selected={selection?.kind === row.group && selection?.id === row.id}
                      onRule={onRule}
                      onLocate={canNavigate && data.livePage ? (item) => jump('prototype', item) : null}
                    />
                  ))
                ) : (
                  <p className="ki-empty">
                    {t('此角色没有获准的命令或查询。', 'No permitted commands or queries.')}
                  </p>
                )}
              </details>
            ))}
          </section>
          <Schema {...{ data, t }} />
          <details className="ki-raw">
            <summary>
              {caret}
              <Code size={17} />
              {preview
                ? t('预览契约 JSON', 'Preview contract JSON')
                : historical
                  ? t('历史契约 JSON', 'Historical contract JSON')
                  : t('工作版契约 JSON', 'Working contract JSON')}
            </summary>
            {hash && (
              <code className="ki-hash">
                {t('工作版', 'Working')} V{version} · SHA-256 {hash}
              </code>
            )}
            <pre tabIndex={0}>{JSON.stringify(contract, null, 2)}</pre>
          </details>
        </>
      )}
    </section>
  )
}
