import React from 'react'
import { deliveryFacts, incompleteDeliveryTasks } from './kernel-developer-evidence.mjs'
import './kernel-delivery-evidence.css'

export function KernelDeliveryEvidence({ evidence, t }) {
  const facts = deliveryFacts(evidence)
  if (!facts) return null
  const incomplete = incompleteDeliveryTasks(evidence)
  const effectiveStatus = incomplete.length > 0 && ['passed', 'not_checked'].includes(facts.status)
    ? 'incomplete' : facts.status
  const status = {
    passed: t('已通过', 'Passed'), failed: t('未通过', 'Failed'), blocked: t('受阻', 'Blocked'),
    running: t('进行中', 'Running'), not_checked: t('未执行或无记录', 'Not run or unrecorded'),
    incomplete: t('未完成（产物缺失）', 'Incomplete (missing artifacts)'),
  }[effectiveStatus]
  const basis = {
    traceable_expectations: t('可追溯预期', 'Traceable expectations'),
    same_source: t('同源场景', 'Same-source scenarios'),
    no_business_scenarios: t('无业务场景', 'No business scenarios'),
    unverified_expectations: t('预期来源未核实', 'Expectation source unverified'),
    unknown: t('来源未知', 'Source unknown'),
  }[facts.basis]
  const defaults = {
    none: t('无待审暂定项', 'No provisional items to review'),
    review_required: t('暂定项待审', 'Provisional items need review'),
    confirmed: t('审阅记录已确认，主体未记录', 'Review recorded as confirmed; actor unrecorded'),
  }[facts.defaultsStatus]
  const exceptions = facts.tasks.filter((task) => ['failed', 'blocked'].includes(task.status))
  return <section className="kde-evidence" data-testid="developer-delivery-evidence" aria-label={t('交付证据', 'Delivery evidence')}>
    <header><strong>{t('交付证据', 'Delivery evidence')}</strong><span>{t('按回执记录', 'From the recorded receipt')}</span></header>
    <div className="kde-grid">
      <div><small>{t('自动检查', 'Automated check')}</small><b>{status}</b><span>{basis}{facts.executions !== null && ` · ${t(`${facts.executions} 次`, `${facts.executions} runs`)}`}</span>
        {facts.scenarios !== null && <span>{t(`${facts.scenarios} 场景`, `${facts.scenarios} scenarios`)}{facts.steps !== null && ` · ${t(`${facts.steps} 步`, `${facts.steps} steps`)}`}</span>}
        {facts.code && <code>{facts.code}</code>}</div>
      <div><small>{t('独立验收', 'Independent acceptance')}</small><b>{t('未建立独立性', 'Independence not established')}</b><span>{t('不能从自动检查推定', 'Not established by automated checks')}</span></div>
      <div><small>{t('部署与批准', 'Deployment and approval')}</small><b>{t('本回执无记录', 'Not recorded in receipt')}</b>{defaults && <span>{defaults}</span>}</div>
    </div>
    {(facts.blockedReason || exceptions.length > 0 || incomplete.length > 0) && <div className="kde-exceptions">
      {facts.blockedReason && <p>{t('交付受阻', 'Delivery blocked')} · <code>{facts.blockedReason}</code></p>}
      {incomplete.length > 0 && <p data-testid="delivery-incomplete-notice">
        {t('执行回执缺少产物，状态：未完成', 'Execution receipt missing artifacts; status: Incomplete')}
        {' · '}
        {incomplete.map((task) => `${task.taskId}${task.missingArtifacts.length ? ` (${task.missingArtifacts.join(', ')})` : ''}`).join('; ')}
      </p>}
      {exceptions.map((task, index) => <p key={task.taskId || index}><code>{task.taskId}</code> · {task.status === 'blocked' ? t('受阻', 'Blocked') : t('失败', 'Failed')}
        {task.reason?.code && <> · <code>{task.reason.code}</code></>}
        {!!task.reason?.dependencies?.length && <> · {t('等待', 'Waiting for')} {task.reason.dependencies.join(', ')}</>}</p>)}
    </div>}
  </section>
}
