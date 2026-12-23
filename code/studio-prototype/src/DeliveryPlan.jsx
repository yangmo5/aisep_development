import React from 'react'
import { CaretRight, CheckCircle, WarningCircle, Path } from '@phosphor-icons/react'
import { deliveryPlan } from './delivery-plan.mjs'
import './delivery-plan.css'

const money = (cents) => '¥' + (cents / 100).toFixed(2)
const result = (value, t) =>
  typeof value === 'number'
    ? money(value)
    : ({
        visible: t('可见', 'Visible'),
        hidden: t('不可见', 'Hidden'),
        ok: t('可预约', 'Booked'),
        denied: t('拒绝', 'Denied'),
        intact: t('未变', 'Unchanged'),
      }[value] ?? t('检查出错', 'Error'))
function caseLabel(item, spec, t) {
  if (item.amount !== undefined) return t('原价 ', 'List price ') + money(item.amount)
  return {
    control: t('同学看已公开的对照留言', 'Peer · public post'),
    author: t('作者看自己的新留言', 'Author · own new post'),
    teacher: t('老师看学生的新留言', 'Teacher · new student post'),
    peer: spec.rules.review
      ? t('同学在审核前看', 'Peer · before review')
      : t('同学在发布后看', 'Peer · after posting'),
    approved: t('同学在通过后看同一条', 'Peer · same post after approval'),
    teacherPost: t('同学看老师的新留言', 'Peer · new teacher post'),
    otherDelete: t('同学删除他人的留言', 'Delete another student’s post'),
    retained: t('原作者再看这条留言', 'Author · after attempted deletion'),
    first: t('甲预约 09:00 – 10:00', 'A books 09:00 – 10:00'),
    overlap: t('乙预约 09:00 – 10:00', 'B books 09:00 – 10:00'),
    unchanged: t('核对原来的预约', 'Check original booking'),
    adjacent: t('乙预约 10:00 – 11:00', 'B books 10:00 – 11:00'),
  }[item.id]
}

// Historical builds must use their own stored evidence. Review is intentionally inert.
export function DeliveryPlan({ spec, job, t }) {
  const plan = job ? job.plan : deliveryPlan(spec)
  if (!plan) return null
  const run = job?.preflight,
    failed = run?.passed === false
  const title = {
    visibility: t('先核对谁能看到留言', 'Check who can see a post first'),
    shared: t('先核对预约冲突', 'Check booking conflicts first'),
    threshold: t('先核对满减门槛', 'Check the rebate threshold first'),
    stateless: t('先生成，再检查折扣', 'Build first, then check discounts'),
  }[plan.reason]
  const reason = {
    visibility: t(
      '用同一条留言，分别核对作者、老师和另一位同学能看到什么。',
      'Check one post as its author, a teacher and another student.',
    ),
    shared: t(
      '两人约同一时段会冲突。再试紧邻的下一小时，排除误拦。',
      'Test a double booking and the next slot to catch false conflicts.',
    ),
    threshold: t(
      '用原价判断能否满减，再核对折后应付金额。',
      'Check eligibility at list price, then compare the final payments.',
    ),
    stateless: t(
      '这版只做单次试算。生成后检查金额、输入边界和应用能否打开。',
      'This version has no shared records. Check totals, input limits and startup after the build.',
    ),
  }[plan.reason]
  const labels = {
    preflight: t('核对规则', 'Rules'),
    generate: t('生成', 'Build'),
    verify: t('检查应用', 'Test app'),
    package: t('打包', 'Package'),
  }
  const Icon = failed ? WarningCircle : run?.passed ? CheckCircle : Path
  return (
    <details
      className={'method' + (failed ? ' method-failed' : '')}
      key={job?.id ?? spec.number}
      open={failed || undefined}
    >
      <summary>
        <Icon size={18} weight={run ? 'fill' : 'regular'} />
        <span>
          {failed
            ? t('核对未通过，已停止生成', 'Check failed. Build stopped.')
            : run?.passed
              ? t(
                  `生成前已核对 ${run.cases.length} 个结果`,
                  `${run.cases.length} outcomes checked before build`,
                )
              : title}
        </span>
        <CaretRight size={14} />
      </summary>
      <div className="method-body">
        <ol aria-label={t('生成顺序', 'Build order')}>
          {plan.steps.map((id) => (
            <li key={id}>{labels[id]}</li>
          ))}
        </ol>
        <div>{reason}</div>
        <CaseTable cases={run?.cases ?? plan.cases} spec={spec} t={t} measured={!!job} />
      </div>
    </details>
  )
}

function CaseTable({ cases, spec, t, measured }) {
  if (!cases.length) return null
  return (
    <table className="case-table">
      <thead>
        <tr>
          <th scope="col">{t('独立样例', 'Isolated examples')}</th>
          <th scope="col">{t('预期', 'Expected')}</th>
          {measured && <th scope="col">{t('实测', 'Actual')}</th>}
        </tr>
      </thead>
      <tbody>
        {cases.map((c) => (
          <tr key={c.id} className={c.passed === false ? 'mismatch' : ''}>
            <td>{caseLabel(c, spec, t)}</td>
            <td>{result(c.expected, t)}</td>
            {measured && (
              <td>{c.actual === undefined ? t('未测', 'Untested') : result(c.actual, t)}</td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// The caller selects the rows supported by the adopted version of this rule.
export function RuleEvidence({ cases, spec, t }) {
  if (!cases?.length || !spec) return null
  const mismatch = cases.some((c) => c.passed === false)
  return (
    <details
      className={'rule-evidence' + (mismatch ? ' method-failed' : '')}
      onToggle={({ currentTarget }) => {
        if (currentTarget.open) currentTarget.scrollIntoView({ block: 'nearest' })
      }}
    >
      <summary>
        {t('独立核对', 'Independent check')} ·{' '}
        {mismatch
          ? t('有差异', 'Mismatch')
          : t(
              `${cases.length} 个结果`,
              `${cases.length} ${cases.length === 1 ? 'result' : 'results'}`,
            )}
      </summary>
      <div className="evidence-cases">
        <small>{t(`V${spec.number} 生成前核对`, `V${spec.number} pre-build checks`)}</small>
        <CaseTable cases={cases} spec={spec} t={t} measured />
      </div>
    </details>
  )
}
