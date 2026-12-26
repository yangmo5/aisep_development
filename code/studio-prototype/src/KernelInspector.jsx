import React, { useState } from 'react'
import {
  CaretRight,
  CaretDown,
  ArrowRight,
  CheckCircle,
  ClipboardText,
  ListChecks,
  WarningCircle,
} from '@phosphor-icons/react'
import { inspectKernel } from './kernel-inspector.mjs'
import { ACCESS_SCOPE_CONFLICT } from './kernel-access-scope.mjs'
import { KernelImpact, KernelImpactAttention, KernelImpactRequest } from './KernelImpact.jsx'
import { KernelModuleGraph } from './KernelModuleGraph.jsx'
import { KernelRuleMatrix } from './KernelRuleMatrix.jsx'
import { KernelStateDiagram } from './KernelStateDiagram.jsx'
import './kernel-inspector.css'

const caret = <CaretRight size={13} className="ki-chevron" />
const number = (n) => n.toLocaleString('en-US')
const plural = (n, one, many = one + 's') => n === 1 ? one : many

function roundTitle({ state, version, appearance, questions }, index, t) {
  const v = version == null ? '' : ` V${version}`
  const titleState = appearance && ['current', 'history'].includes(state) ? 'appearance' : state
  const status = {
    current: (version === 1 ? t('首版', 'First version') : t('已采用', 'Adopted')) + v,
    history: t('历史版', 'History') + v,
    appearance: t('已采用界面调整', 'UI applied') + v,
    preview: appearance ? t('界面预览', 'UI preview') : t('改动预览', 'Preview'),
    inactive: t('预览已离开', 'Preview closed'),
    replaced: t('由后续预览替代', 'Replaced by a later preview'),
    answer: t('仅答复', 'Answer only'),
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

function CheckStatus({ data, t }) {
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

export function KernelInspector({
  kernel,
  turns,
  steps,
  actor,
  submitting,
  flight,
  resume,
  t,
  focus = {},
  navigate,
  trialReadback,
  trialObservation,
}) {
  const [choice, setChoice] = useState(null)
  const [showMatrix, setShowMatrix] = useState(false)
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
    navigate?.('understanding', { requestId: data.rounds[round]?.revisionKey, kind: undefined,
      id: undefined, path: undefined, file: undefined })
  }
  const jump = (view, row, requestId = data.revisionKey) => navigate?.(view, {
    requestId, kind: row?.group, id: row?.id, path: undefined, file: undefined,
  })
  const selection = !data.missingRequest && focus.requestId === data.revisionKey ? focus : null
  const { contract, version, preview, origin, journey } = data
  const historical = journey?.state === 'history' || (!!contract && !data.livePage && !preview &&
    (journey?.state === 'appearance' || journey?.state === 'current' &&
      !!(kernel?.preview?.request || kernel?.current?.appearances?.length)))
  const inspectingEarlier = journey && data.round < data.rounds.length - 1 && !historical
  const canNavigate = !!navigate && !!data.revisionKey
  const onRule = canNavigate && contract ? (row) => jump('dsl', row, row.dslRequest ??
    (row.priorVersion == null ? data.revisionKey : `version-${row.priorVersion}`)) : null
  const activeVersion = kernel?.current?.request ?? (kernel?.current?.number && `version-${kernel.current.number}`)
  const canOpenRules = navigate && (contract ? data.revisionKey : activeVersion)
  const hasModuleGraphs = !!data.visualModel?.moduleGraphs?.modules?.length
  const simpleStatus = {
    answer: t('本轮仅答复。', 'This round answered a question.'),
    appearance: t('本轮更新界面，沿用已有业务规则。', 'This round updated the UI and kept the business rules.'),
    inactive: journey?.recordedPreview
      ? t('本轮预览当前未打开，也没有关联到已采用的版本。', 'This preview is closed and has no linked adopted version.')
      : t('本轮没有关联的规则版本。', 'No rule version is linked to this round.'),
    replaced: t('这一步由本次预览的后续修改接续。', 'A later step in the active preview follows this request.'),
    unlinked: t('本轮没有关联的规则版本。', 'No rule version is linked to this round.'),
    pending: !journey?.questions.length && t('正在等待澄清回答。', 'Waiting for clarification.'),
    processing: data.active.at(-1)?.name || t('正在连接内核', 'Connecting to the kernel'),
  }[journey?.appearance ? 'appearance' : journey?.state]

  return (
    <section className="kernel-inspector" aria-label={t('需求理解', 'Requirement understanding')} tabIndex={navigate ? undefined : 0}>
      {journey && <header className="ki-impact-title">
        <div>
          <h2>{t('本轮核对', 'Round review')}</h2>
          {preview && <span>{data.appearance ? t('界面预览 · 未采用', 'UI preview · not adopted')
            : version == null ? t('预览 · 未采用', 'Preview · not adopted')
              : t(`基于 V${version} 的预览 · 未采用`, `Preview from V${version} · not adopted`)}</span>}
          {historical && <span>{t('历史只读', 'History · read only')}{version != null && ` · V${version}`}</span>}
          {inspectingEarlier && <span>{t('只读查看所选轮次', 'Read-only view of the selected round')}</span>}
          {journey.state === 'pending' && !journey.questions.length && data.workingVersion == null &&
            <span>{t('暂无工作版', 'No working version yet')}</span>}
          {!historical && !preview && journey.state === 'current' && !data.livePage && version != null &&
            <span>{t('业务规则', 'Business rules')} V{version}</span>}
        </div>
        <div className="ki-round">
          <select aria-label={t('查看需求轮次', 'Inspect request round')} value={data.round}
            onChange={(event) => choose(Number(event.target.value))}>
            {data.rounds.map((entry, i) => <option key={entry.requestId ?? i} value={i}>{roundTitle(entry, i, t)}</option>)}
          </select>
          <CaretDown size={14} weight="bold" aria-hidden="true" />
        </div>
      </header>}
      {data.missingRequest && <p className="ki-alert" role="status">
        {t('未找到所选轮次的理解记录。下方显示可查的轮次。', 'No understanding record for the selected request. Available rounds appear below.')}
      </p>}
      <div key={`${kernel?.session}-${latest}-${data.round}-${journey?.state}`} className="ki-impact-round">
        <KernelImpactAttention {...{ data, onRule, t }} />
        {simpleStatus && <p className="ki-impact-state" role={journey.state === 'processing' ? 'status' : undefined}>{simpleStatus}</p>}
        {journey?.stepPresentationOnly && !data.appearance && (
          <p className="ki-impact-state">{t('本次界面调整保留同一预览中的前序业务改动。',
            'This UI edit keeps the earlier business changes in the same preview.')}</p>
        )}
        <KernelImpactRequest data={data} t={t} />
        <KernelImpact {...{ data, selection, onRule, t }}
          trialObservation={data.livePage && !data.missingRequest && trialObservation &&
            trialObservation.requestId === data.requestId &&
            trialObservation.version === (kernel?.preview ?? kernel?.current)?.number
            ? trialObservation : null} />
        {data.livePage && !data.missingRequest && trialReadback}
        {contract && !data.appearance && data.visualModel && (
          <>
            {hasModuleGraphs && (
              <KernelModuleGraph
                moduleGraphs={data.visualModel.moduleGraphs}
                onRule={onRule}
                matrixVisible={showMatrix}
                onToggleMatrix={() => setShowMatrix((v) => !v)}
                t={t}
              />
            )}
            {(!hasModuleGraphs || showMatrix) && (
              <KernelRuleMatrix matrix={data.visualModel.permissionMatrix} {...{ onRule, t }} />
            )}
            <KernelStateDiagram machines={data.visualModel.stateMachines} {...{ onRule, t }} />
          </>
        )}
        {!journey && <div className="ki-idle"><ClipboardText size={30} aria-hidden="true" />
          <h3>{t('暂无工作版', 'No working version yet')}</h3>
          <p>{t('生成原型后可查看实际规则和检查。', 'Rules and checks appear after a prototype is created.')}</p>
        </div>}
      </div>
      {(canOpenRules || navigate && journey) && <nav className="ki-impact-tools" aria-label={t('查看其他依据', 'Browse further evidence')}>
        {canOpenRules && <button type="button" onClick={() => jump('dsl', null, contract ? data.revisionKey : activeVersion)}>
          {contract ? t('全部规则', 'All rules') : t('当前规则', 'Current rules')}<ArrowRight size={13} aria-hidden="true" />
        </button>}
        {canNavigate && contract && <button type="button" onClick={() => jump('changes')}>{t('变更对照', 'Compare changes')}<ArrowRight size={13} aria-hidden="true" /></button>}
        {navigate && journey && <button type="button" onClick={() => jump('knowledge')}>{t('知识库', 'Knowledge library')}<ArrowRight size={13} aria-hidden="true" /></button>}
      </nav>}
      {(contract || journey?.check) && <details className="ki-impact-disclosure" key={`checks-${data.round}`}>
        <summary>{caret}<b>{t('检查记录', 'Check records')}</b></summary>
        {data.appearance && <p className="ki-soft">{t('以下为原业务版的检查记录。', 'Checks below belong to the underlying business version.')}</p>}
        <CheckStatus data={contract ? data : { check: journey.check, missing: null }} t={t} />
      </details>}
      {(data.active.length > 0 || origin?.clarification || (origin && !data.failure)) && (
        <details className="ki-impact-disclosure" key={`trace-${data.round}`}>
          <summary>{caret}<b>{t('调用与耗时记录', 'Calls and timing')}</b></summary>
          {!!data.active.length && <Activity steps={data.active} t={t} running />}
          {origin?.clarification && <Activity {...origin.clarification} label={t('需求澄清', 'Clarification')} t={t} />}
          {origin && !data.failure && !(journey?.state === 'processing' && flight) && (
            <Activity steps={origin.steps} usage={origin.usage} duration={origin.duration}
              label={origin.clarification && t('提交回答后', 'After answers')} t={t} />
          )}
        </details>
      )}
    </section>
  )
}
