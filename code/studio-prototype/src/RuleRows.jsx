import React, { Fragment, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  CaretRight,
  ChalkboardTeacher,
  CrosshairSimple,
  Student,
  UserCircle,
} from '@phosphor-icons/react'
import { ruleLines, ruleChanges, ruleSources, trialPost, currentQuote } from './rule-view.mjs'
import { RuleEvidence } from './DeliveryPlan.jsx'
import './rule-view.css'

function Visibility({ t, observed, review, active, outsider }) {
  const columns = review ? ['pending', 'approved'] : ['approved']
  const labels = {
    author: t('作者', 'Author'),
    peer: t('另一位同学', 'Classmate'),
    teacher: t('老师', 'Teacher'),
  }
  return (
    <div>
      <table className="visibility-grid">
        <thead>
          <tr>
            <th>{t('规则预期', 'Expected')}</th>
            {review && <th>{t('待审核', 'Pending')}</th>}
            <th>{review ? t('通过后', 'Approved') : t('发布后', 'Posted')}</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(labels).map(([role, who]) => (
            <tr key={role}>
              <th>{who}</th>
              {columns.map((stage) => {
                const actual = observed?.proof[stage][role]
                const hidden = stage === 'pending' && role === 'peer'
                return (
                  <td key={stage}>
                    {hidden
                      ? t('不可见', 'Hidden')
                      : stage === 'pending' && role === 'teacher'
                        ? t('可审核', 'Can review')
                        : t('可见', 'Visible')}
                    {active && (
                      <small
                        className={actual && (actual === 'hidden') !== hidden ? 'mismatch' : ''}
                      >
                        {actual === 'visible'
                          ? t('实测可见', 'Seen')
                          : actual === 'hidden'
                            ? t('实测未显示', 'Not shown')
                            : t('未测', 'Untested')}
                      </small>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {active && !outsider && (
        <small className="trace-record">
          {observed ? (
            <>
              {observed.row.trialEntry ? t('本次试用', 'Trial post') : t('样例留言', 'Sample post')}{' '}
              ·{' '}
              <q>
                {observed.row.body.slice(0, 32)}
                {observed.row.body.length > 32 ? '…' : ''}
              </q>
            </>
          ) : (
            t(
              '当前身份下未显示可对照的留言。可切换身份，或以学生身份发布一条。',
              'No matching post is shown for this identity. Switch identities or post as a student.',
            )
          )}
        </small>
      )}
    </div>
  )
}
function Timeline({ t }) {
  return (
    <div className="slot-example">
      <small>{t('示例 · 两人预约同一间琴房', 'Example · two students, one room')}</small>
      <div>
        <span>09:00</span>
        <span>10:00</span>
        <span>11:00</span>
      </div>
      <div>
        <b>{t('已占用', 'Booked')}</b>
        <b>{t('紧邻 · 不冲突', 'Adjacent · no conflict')}</b>
      </div>
      <div>
        <b>{t('重复预约 · 拒绝', 'Overlap · denied')}</b>
      </div>
    </div>
  )
}
function Calculation({ p, r, t }) {
  const quote = currentQuote(p)
  if (!quote)
    return <p>{t('试算输入不完整，暂时没有结果。', 'Check the trial inputs to see a result.')}</p>
  const { amount, formula, fields } = quote
  return (
    <div className="rule-math">
      <small>
        {t('当前试算', 'Trial')} · {fields.price} × {fields.count} ＝ {amount / 100}{' '}
        {t('元', 'CNY')}
      </small>
      {!!r.threshold && (
        <p>
          {t('按原价判断', 'List price test')}　{amount / 100}{' '}
          {amount >= r.threshold * 100 ? '≥' : '<'} {r.threshold}
        </p>
      )}
      <strong>{formula}</strong>
      <small>
        {t(
          '折后四舍五入到分，实付最低为零。',
          'Round to cents before the rebate, with a minimum of zero.',
        )}
      </small>
    </div>
  )
}
function Origin({ p, id, v, preview, t }) {
  const sources = ruleSources(p, id, v, preview)
  const labels = {
    sample: t('样例原话', 'Example brief'),
    quote: t('用户原话', 'Your words'),
    answer: t('已答澄清', 'Answer'),
    edit: t('规则编辑', 'Edited rule'),
  }
  if (!sources.length)
    return (
      <p className="rule-default">
        {t('依据 · 样例设定，未单独确认', 'Source · example default, not confirmed separately')}
      </p>
    )
  return (
    <details className="rule-origin">
      <summary>
        {t('看原话', 'View source')} ·{' '}
        {[...new Set(sources.map((s) => labels[s.source]))].join(' / ')}
      </summary>
      {sources.map(({ source, text, index }, i) => (
        <blockquote key={i}>
          <small>
            {labels[source]} · {t(`第 ${index + 1} 轮`, `Turn ${index + 1}`)}
          </small>
          {text}
        </blockquote>
      ))}
    </details>
  )
}
function TrialLink({ p, id, t, locate, observed, r }) {
  const [message, set] = useState('')
  const row = id === 'post' ? observed?.row : p.kind === 'board' && trialPost(p, id)
  const denied =
    (p.kind === 'board' &&
      (p.actor === 'x'
        ? id !== 'access'
        : id === 'access' ||
          (id === 'review' && p.actor !== 't') ||
          (id === 'post' && p.actor === 't' && !row))) ||
    (p.kind === 'music' && (p.actor === 't') !== (id === 'staff'))
  if (denied)
    return (
      <p>
        {t(
          '当前身份不适用，请在右侧切换试用身份。',
          'Switch trial identities on the right to see this action.',
        )}
      </p>
    )
  const missing = p.kind === 'board' && !row && (id === 'remove' || (id === 'review' && r.review))
  return (
    <div className="rule-locate">
      {missing && (
        <span>{t('当前身份下暂无对应记录。', 'No matching record for this identity.')}</span>
      )}
      {!missing && (
        <button type="button" onClick={() => set(locate(id, row?.id))}>
          <CrosshairSimple size={16} />
          {t('在原型中查看', 'Show in prototype')}
        </button>
      )}
      <span role="status">{message}</span>
    </div>
  )
}
function Detail({ p, t, item, from, r, v, locate, past, compact, job, observed }) {
  const { id, flow } = item,
    ref = useRef(null)
  const preview = !past && !!p.preview,
    changes = ruleChanges(p.kind, id, from, r, t)
  const active = !past && !compact && !!locate
  useLayoutEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [id])
  const proof =
    {
      post: ['author', 'peer', 'teacher', 'approved'],
      review: ['teacherPost'],
      remove: ['otherDelete', 'retained'],
      overlap: ['overlap', 'unchanged', 'adjacent'],
      total: ['below', 'at', 'above'],
    }[id] || []
  const observations =
    job?.preflight?.cases?.filter((c) => proof.includes(c.id) && c.actual !== undefined) || []
  return (
    <div className="rule-detail" ref={ref}>
      <div
        className="rule-flow"
        aria-label={t('角色、动作、条件与结果', 'Role, action, condition and result')}
      >
        {flow.map((s, i) => (
          <Fragment key={i}>
            {i > 0 && <ArrowRight size={13} />}
            <span>{s}</span>
          </Fragment>
        ))}
      </div>
      {id === 'post' && (
        <Visibility
          t={t}
          observed={active ? observed : null}
          review={!!r.review}
          active={active}
          outsider={p.actor === 'x'}
        />
      )}
      {id === 'review' && r.review === 'students' && (
        <p>
          {t(
            '只改变新留言，之前待审的留言仍需老师通过。',
            'Earlier pending posts still need approval.',
          )}
        </p>
      )}
      {id === 'overlap' && <Timeline t={t} />}
      {p.kind === 'price' && active && <Calculation {...{ p, r, t }} />}
      {changes.map(([label, before, after]) => (
        <p className="rule-change" key={label}>
          {preview ? t('预览', 'Preview') : t('本版', 'This version')} · {label}　{before} →{' '}
          <b>{after}</b>
        </p>
      ))}
      <Origin {...{ p, id, v, preview, t }} />
      <div className="rule-status">
        {active && p.kind !== 'price' && id !== 'post' && (
          <span>{t('试用 · 尚未核对', 'Trial · untested')}</span>
        )}
        {observations.length ? (
          <RuleEvidence cases={observations} spec={job.spec} t={t} />
        ) : (
          <span>{t('独立核对 · 未测', 'Independent check · untested')}</span>
        )}
      </div>
      {active && (
        <TrialLink
          key={[p.actor, p.preview?.id, p.versions.length, observed?.row.id].join('.')}
          {...{ p, id, t, locate, observed, r }}
        />
      )}
    </div>
  )
}
export function RuleRows(props) {
  const { p, t, r, from } = props,
    [open, setOpen] = useState(null),
    prefix = useId()
  const items = ruleLines(p.kind, r, t)
  return (
    <div className="sum-rows rule-rows">
      {items.map((item, i) => {
        const { id, group, line, flow } = item,
          first = items[i - 1]?.group !== group
        const Icon =
          group === 1 ? ChalkboardTeacher : group === 0 && p.kind !== 'price' ? Student : UserCircle
        const changed = ruleChanges(p.kind, id, from, r, t).length > 0
        return (
          <div className="sum-row" key={id}>
            {first && (
              <div className="role-title">
                <Icon size={17} weight="duotone" />
                <b>{flow[0]}</b>
              </div>
            )}
            <button
              type="button"
              data-rule={id}
              aria-expanded={id === open}
              aria-controls={id === open ? prefix + id : undefined}
              className="rule-line"
              onClick={() => setOpen(open === id ? null : id)}
            >
              <span>{changed ? <mark>{line}</mark> : line}</span>
              <CaretRight size={13} />
            </button>
            {open === id && (
              <div id={prefix + id} className="rule-below">
                <Detail {...props} item={item} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
