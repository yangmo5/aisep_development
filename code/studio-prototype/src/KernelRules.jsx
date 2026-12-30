import React, { useEffect, useState } from 'react'
import {
  ArrowRight, BracketsCurly, CaretRight, CheckCircle, ClockCounterClockwise, Code, Database,
  FileCode, GitBranch, GitDiff, Layout, LinkSimple, LockKey, ShieldCheck, Trash, XCircle,
} from '@phosphor-icons/react'
import { api, base, issue } from './kernel-client.mjs'
import { viewFailure } from './kernel-resume.mjs'
import { label, term } from '../../shared/kernel-vocabulary.js'
import {
  atPath, checkEvidence, commandBranches, compareRules, comparisonBase, dataRelations, expressionText,
  groupTitle, list, pickRule, revisionChoices, revisionFor, revisionTitle, ruleEntities, ruleFocus,
  rulesOf, ruleTitle,
} from './kernel-rules.mjs'
import { compareFiles, jsonSourceRange, pageBinding, pageObservation, useRuleSource } from './kernel-rules-sources.mjs'
import { findingText, measurementText } from './ProductDesign.jsx'
import { KernelTuple8View } from './KernelTuple8View.jsx'
import { stabilityReceiptView } from './kernel-stability-receipt.mjs'
import { inspectKernel } from './kernel-inspector.mjs'
import './kernel-rules.css'

const contractFile = 'contract.json'
const pageFile = 'ui/index.html'
const kindMode = (kind) => kind === 'entities' ? 'data' : kind === 'roles' ? 'access' : 'flow'
const pick = (contract, kind, id) => pickRule(contract, { kind, id })
const showValue = (value, t) => value === undefined ? t('无', 'Absent') : JSON.stringify(value)
const fieldTitle = (spec, entity, field, t) =>
  term(spec.labels, 'fields', `${entity}.${field}`, t(true, false), label(field, t(true, false)))

export function KernelDsl(props) { return <RuleWorkspace {...props} view="dsl" /> }
export function KernelChanges(props) { return <RuleWorkspace {...props} view="changes" /> }

function RuleWorkspace({ model, t, projectId, focus = {}, navigate, view, onTraceDecision }) {
  const changes = view === 'changes'
  const revisions = revisionChoices(model.kernel, model.turns, changes)
  const revision = revisionFor(revisions, focus.requestId)
  const workingRevision = revisions.find((item) => item.active) ?? revisions.find((item) => item.state === 'current')
  const workingNumber = model.kernel?.current?.number
  const retainedWorking = ['failed', 'blocked'].includes(focus.roundStatus) &&
    focus.baseRevision === workingNumber && !!focus.baseHash && focus.baseHash === model.kernel?.working?.hash
  const title = changes ? t('变更对照', 'Compare changes') : t('本轮规格与依据', 'Specification and evidence')
  const turn = revision?.turn ?? model.turns?.find((item) => item.requestId === revision?.requestId)
  const context = { t, projectId, focus, navigate, revision, turn, kernel: model.kernel, model, onTraceDecision,
    stamp: model.kernel?.session, ready: !model.loading }
  return (
    <section className="kernel-rules" aria-label={title} lang={t('zh-CN', 'en')}>
      <div className="kr-content">
        <header className="kr-heading">
          <div className="kr-title">
            {changes ? <GitDiff aria-hidden="true" /> : <BracketsCurly aria-hidden="true" />}
            <h2>{title}</h2>
            {!changes && revision?.spec && <code>{revision.spec.contract.version}</code>}
          </div>
          {!!revisions.length && (
            <select aria-label={t('查看的版本', 'Version to inspect')} value={revision?.key ?? ''}
              onChange={(event) => {
                const next = revisions.find((item) => item.key === event.target.value)
                navigate(view, { requestId: next.requestId ?? next.key, path: undefined, file: undefined })
              }}>
              {!revision && <option value="" disabled>{t('该轮没有规格快照', 'No snapshot for this request')}</option>}
              {revisions.map((item) => <option value={item.key} key={item.key}>{revisionTitle(item, t)}</option>)}
            </select>
          )}
        </header>
        {model.loading ? <p className="kr-empty" role="status">{t('正在读取工作版…', 'Loading the working version…')}</p>
          : model.problem ? <p className="kr-empty">{issue(model.problem, t)}</p>
          : !revision ? <div className="kr-empty kr-missing-revision" role="status">
            <p>{focus.requestId
              ? retainedWorking
                ? t(`这次请求没有生成规格，工作版保留在 V${workingNumber}。`, `This request produced no specification. Working version V${workingNumber} was retained.`)
                : t('这次请求没有可查看的规格快照。', 'This request has no available specification snapshot.')
              : t('工作版尚无可执行契约。', 'The working version has no executable contract yet.')}</p>
            {workingRevision && <button type="button" className="kr-link" onClick={() => navigate(view, {
              requestId: workingRevision.requestId ?? workingRevision.key, roundStatus: undefined,
              baseRevision: undefined, baseHash: undefined, kind: undefined, id: undefined, path: undefined, file: undefined,
            })}>{t(`查看当前工作版 V${workingNumber}`, `View current working version V${workingNumber}`)} <ArrowRight aria-hidden="true" /></button>}
          </div>
          : changes ? <ChangesWorkspace key={revision.key} context={context} revisions={revisions} />
          : <DslWorkspace context={context} />}
      </div>
    </section>
  )
}

function DslWorkspace({ context }) {
  const { t, revision, focus, navigate } = context
  const { spec } = revision
  const contract = spec.contract
  const entry = pickRule(contract, focus)
  const hasExplicitFocus = Boolean(focus.file || focus.kind || focus.id || focus.path)
  const preferred = !hasExplicitFocus ? 'tuple8' : focus.file === contractFile ? 'source' : kindMode(entry?.kind)
  const [mode, setMode] = useState(preferred)
  const [toolsOpen, setToolsOpen] = useState(hasExplicitFocus)
  useEffect(() => { setMode(preferred) }, [preferred, focus.kind, focus.id, focus.file, focus.path])
  useEffect(() => { if (hasExplicitFocus) setToolsOpen(true) }, [hasExplicitFocus, focus.kind, focus.id, focus.file, focus.path])
  function open(rule, path = rule.path, file) {
    setMode(file === contractFile ? 'source' : kindMode(rule.kind))
    navigate('dsl', ruleFocus(revision, rule, path, file))
  }
  const modes = [
    ['tuple8', BracketsCurly, t('8 元组总览', '8-Tuple Overview')],
    ['flow', GitBranch, t('条件与结果', 'Flow')],
    ['data', Database, t('数据关系', 'Data')],
    ['access', ShieldCheck, t('权限矩阵', 'Permissions')],
    ['presentation', Layout, t('界面 DSL (P) & 样式记忆', 'Presentation (P)')],
    ['source', Code, t('契约源码', 'Source')],
  ]
  const operations = ['commands', 'queries', 'invariants'].flatMap((kind) => rulesOf(contract, kind))
  const options = operations.filter((item) => item.kind === entry?.kind)
  const operation = options.length ? entry : null
  const source = (rule, path) => open(rule, path, contractFile)
  return (
    <>
      <RequestContext context={context} />
      <details className="kr-technical" open={toolsOpen} onToggle={(event) => setToolsOpen(event.currentTarget.open)}>
      <summary>{t('查看完整规约与规则', 'Inspect the full contract and rules')} <span>{t('八元组 · 条件 · 数据 · 权限', '8-tuple · conditions · data · permissions')}</span></summary>
      <div className="kr-modes" role="group" aria-label={t('契约视图', 'Contract view')}>
        {modes.map(([id, Icon, name]) => (
          <button type="button" aria-pressed={id === mode} key={id} onClick={() => setMode(id)}>
            <Icon aria-hidden="true" />{name}
          </button>
        ))}
        <button type="button" className="kr-link" style={{ marginLeft: 'auto' }} onClick={() => navigate('changes', { requestId: revision.requestId })}>
          <GitDiff aria-hidden="true" />{t('变更对照', 'Diff')}
        </button>
      </div>
      {entry?.pathMissing && <p className="kr-note">{t('该路径在所选快照中已变化。', 'The path has changed in this snapshot.')}</p>}
      {!entry && (focus.kind || focus.id) && <p role="status" className="kr-note">{t('所选规则在这个版本中不存在。', 'The selected rule is missing from this version.')}</p>}
      {mode === 'tuple8' && <KernelTuple8View context={context} />}
      {mode === 'flow' && (
        <>
          <div className="kr-tools">
            <select aria-label={t('查看的规则', 'Rule to inspect')} value={operation?.path ?? ''}
              onChange={(event) => open(operations.find((item) => event.target.value === item.path))}>
              {!operation && <option value="" disabled>{t('选择操作或约束', 'Select a rule')}</option>}
              {['commands', 'queries', 'invariants'].map((kind) => operations.some((rule) => rule.kind === kind) && (
                <optgroup label={groupTitle(kind, t)} key={kind}>
                  {operations.filter((rule) => rule.kind === kind).map((rule) => (
                    <option key={rule.path} value={rule.path}>{ruleTitle(spec, kind, rule.id, t)}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {operation && <button type="button" className="kr-link" onClick={() => source(operation, operation.sourcePath)}>
              <Code aria-hidden="true" />{t('定位源码', 'Locate in source')}
            </button>}
          </div>
          {operation && <RuleFlow context={context} entry={operation} open={open} source={source} />}
        </>
      )}
      {mode === 'data' && <DataView context={context} entry={entry} open={open} source={source} />}
      {mode === 'access' && <PermissionView context={context} entry={entry} open={open} />}
      {mode === 'presentation' && <PresentationDslView context={context} />}
      {mode === 'source' && <ContractSource key={entry?.sourcePath} context={context} entry={entry} />}
      </details>
    </>
  )
}

function RequestContext({ context }) {
  const { t, revision, model, navigate, onTraceDecision } = context
  const requestId = revision.requestId ?? revision.key
  const data = inspectKernel({ kernel: model.kernel, turns: model.turns, steps: [], actor: model.actor, requestId }, t)
  const journey = data.missingRequest ? null : data.journey
  const text = journey && data.origin?.text
  const questions = journey?.questions ?? []
  const interpretation = journey?.understanding
  const facts = (interpretation?.facts ?? []).filter((item) => item.trim() !== text?.trim())
  const inferences = interpretation?.inferences ?? []
  const impacts = journey?.impacts ?? []
  const knowledge = journey?.knowledge ?? []
  const link = (view) => navigate(view, { requestId, kind: undefined, id: undefined, path: undefined, file: undefined })
  const roundRuleRefs = (() => {
    const spec = revision?.spec
    const changes = list(spec?.changes).filter((c) => c?.group && c?.id).map((c) => `${c.group}.${c.id}`)
    if (changes.length) return [...new Set(changes)]
    const contract = spec?.contract
    if (!contract) return []
    const matchedSources = new Set()
    const texts = [text, ...questions.map((q) => q?.answer)].filter((v) => typeof v === 'string' && v.trim())
    for (const s of list(contract.sources)) {
      if (s?.id && s.kind !== 'question' && texts.some((val) => val.includes(s.text) || String(s.text || '').includes(val))) {
        matchedSources.add(s.id)
      }
    }
    const refs = []
    for (const group of ['commands', 'queries', 'invariants']) {
      for (const rule of list(contract[group])) {
        if (!rule?.id) continue
        if (!matchedSources.size || list(rule.sources).some((sid) => matchedSources.has(sid))) {
          refs.push(`${group}.${rule.id}`)
        }
      }
    }
    return [...new Set(refs)].slice(0, 12)
  })()
  const userDecisionLabel = text ? (text.length > 36 ? text.slice(0, 36) + '…' : text) : t(`第 ${revision?.spec?.number ?? ''} 版规则决定`, `V${revision?.spec?.number ?? ''} rule decision`)
  return <section className="kr-request-context" aria-label={t('本轮请求与依据', 'Request and evidence')}>
    <div className="kr-journey-heading"><div><h3>{t('从请求到结果', 'From request to result')}</h3>
      <p>{t('所选轮次的记录', 'Records for the selected request')}</p></div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {onTraceDecision && (
          <button type="button" className="kr-link" data-testid="trace-user-decision"
            onClick={() => onTraceDecision({
              id: `round-${requestId}`,
              kind: 'user-decision',
              label: userDecisionLabel,
              summary: text || '',
              requestId: revision.requestId ?? null,
              ruleRefs: roundRuleRefs,
              ...(!text && { attribution: 'unknown' }),
            })}>
            {t('追踪本轮决定', 'Trace round decision')}
          </button>
        )}
        <button type="button" onClick={() => link('collaboration')}>{t('查看执行', 'View execution')} <ArrowRight aria-hidden="true" /></button>
      </div></div>
    <ol className="kr-journey">
    <li><div className="kr-journey-step"><span>01</span><strong>{t('用户提出与实答', 'Request and answers')}</strong></div><div>
    {text ? <blockquote>{text}</blockquote> : <p data-testid="developer-unknown-provenance">{t('来源未知：此版本没有可关联的原话记录。', 'Source unknown: no original request is linked to this version.')}</p>}
    {questions.length ? <dl>
      {questions.map((question, index) => <div key={index}>
        <dt>{question.text || t('问题未记录', 'Question unavailable')}</dt>
        <dd>{question.answer || (question.sameAnswerAs
          ? t(`同第 ${question.sameAnswerAs} 题实答`, `Same answer as question ${question.sameAnswerAs}`)
          : t('实答未记录', 'No answer recorded'))}</dd>
      </div>)}
    </dl> : <p>{t('本轮没有关联的实答记录。', 'No submitted answers are linked to this request.')}</p>}</div></li>
    <li><div className="kr-journey-step"><span>02</span><strong>{t('模型解释', 'Model interpretation')}</strong></div><div>
      {facts.length > 0 && <p><b>{t('记录的事实', 'Recorded facts')}</b> {facts.slice(0, 2).join(' · ')}</p>}
      {inferences.length > 0 && <p><b>{t('模型推断', 'Model inference')}</b> {inferences.slice(0, 2).join(' · ')}</p>}
      {!facts.length && !inferences.length && <p>{journey?.brief || t('本轮没有记录解释。', 'No interpretation was recorded for this request.')}</p>}
      {!!revision?.spec?.aiDefaults?.length && <details className="kr-details" data-testid="developer-provisional-defaults">
        <summary>{t(`本版暂定建议 ${revision.spec.aiDefaults.length} 项`, `${revision.spec.aiDefaults.length} provisional suggestions`)}</summary>
        {revision.spec.aiDefaults.map(item => <p key={item.id}><b>{item.label}</b>{item.summary && ` · ${item.summary}`}
          {' · '}{item.attribution === 'unknown' ? t('来源未知', 'Source unknown') : item.revocationRequested
            ? t('关闭请求是否落实待核对', 'Close request implementation unconfirmed')
            : item.active === false ? t('记录标为关闭，是否落实待核对', 'Recorded as closed; implementation unconfirmed')
            : t('是否落实待核对', 'Implementation unconfirmed')}
          {' · '}{t('建议未单独核验', 'Suggestion not separately verified')}
          {onTraceDecision && <> {' '}
            <button type="button" className="kr-link" data-testid={`trace-decision-${item.id}`}
              onClick={() => onTraceDecision({ ...item, kind: 'default' })}>
              {t('追踪决定', 'Trace decision')}
            </button>
          </>}
          {(item.previousSuggestions ?? []).map((prior, index) => <span key={index}> · {t('之前的建议', 'Earlier suggestion')} {prior.label}{prior.summary && ` · ${prior.summary}`}{prior.revocationRequested && ` · ${t('曾请求关闭，落实待核对', 'Close requested; implementation unconfirmed')}`}</span>)}
        </p>)}
      </details>}
      <button type="button" onClick={() => link('understanding')}>{t('查看本轮理解', 'Review this request')} ↗</button>
    </div></li>
    <li><div className="kr-journey-step"><span>03</span><strong>{t('规则与改动', 'Rules and changes')}</strong></div><div>
      {journey?.appearance ? <p>{t('仅调整外观，业务版未变。', 'Appearance only; business rules unchanged.')}</p>
        : impacts.length ? <ul>{impacts.slice(0, 3).map((item, index) => <li key={index}><b>{[item.role, item.action].filter(Boolean).join(' · ')}</b>{item.summary && <> {item.summary}</>}</li>)}</ul>
          : <p>{t('本轮未记录可概括的规则变化。', 'No rule changes were summarized for this request.')}</p>}
      <button type="button" onClick={() => link('changes')}>{t('查看变更对照', 'Compare changes')} ↗</button>
    </div></li>
    <li><div className="kr-journey-step"><span>04</span><strong>{t('参考与交付', 'References and delivery')}</strong></div><div>
      {knowledge.length ? <p>{knowledge.slice(0, 2).map((item) => [item.title || item.id, item.version,
        item.status === 'excluded' ? t('已排除', 'Excluded') : item.status === 'provided' ? t('已提供', 'Provided') : t('状态未记录', 'Status unrecorded')].filter(Boolean).join(' · ')).join(' / ')}{knowledge.length > 2 ? ` +${knowledge.length - 2}` : ''}</p>
        : <p>{t('本轮没有记录可核对的参考。', 'No references were recorded for this request.')}</p>}
      <nav aria-label={t('沿本轮查看', 'Follow this request')}>
      <button type="button" onClick={() => link('understanding')}>{t('本轮规则', 'Round review')}</button>
      <button type="button" onClick={() => link('knowledge')}>{t('知识与依据', 'Knowledge and sources')}</button>
      <button type="button" onClick={() => link('collaboration')}>{t('执行记录', 'Execution records')}</button>
      <button type="button" onClick={() => link('delivery')}>{t('交付结果', 'Delivery')}</button>
      </nav></div></li></ol>
  </section>
}

function PresentationDslView({ context }) {
  const { t, revision, projectId, kernel, model } = context
  const { spec } = revision
  const pres = spec.presentation || null
  const receipt = spec.stabilityReceipt || null
  const stability = stabilityReceiptView(receipt, t)
  const [removing, setRemoving] = useState(null)

  async function removeOverride(target, clearAll = false) {
    if (!projectId || !kernel?.session || removing) return
    setRemoving(clearAll ? '__all__' : target)
    try {
      await api(`${base(projectId)}/kernel`, {
        method: 'POST',
        body: { method: 'removeStyleOverride', session: kernel.session, ...(clearAll ? { clearAll: true } : { target }) },
      })
      await model?.refresh?.()
    } finally {
      setRemoving(null)
    }
  }

  if (!pres) {
    return (
      <div className="kr-stack" data-testid="dsl-presentation-view">
        <p className="kr-note">{t('该版本尚未升级为原生 8 元组 Presentation (P) 界面模型。', 'This version does not have a native Presentation (P) model yet.')}</p>
      </div>
    )
  }

  const overrides = Array.isArray(pres.overrides) ? pres.overrides : []
  const views = Array.isArray(pres.views) ? pres.views : []
  function renderNode(node, depth = 0) {
    if (!node || typeof node !== 'object') return null
    const children = Array.isArray(node.children) ? node.children : []
    return (
      <li key={node.id || `${node.type}-${depth}`}>
        <code>{node.type || node.kind}</code>
        {' · '}
        <strong>{node.label || node.title || node.id}</strong>
        {node.id && <code style={{ marginLeft: 5, opacity: 0.72 }}>#{node.id}</code>}
        {node.query && <span style={{ marginLeft: 6, color: '#2563eb' }}>query:{node.query}</span>}
        {node.command && <span style={{ marginLeft: 6, color: '#059669' }}>cmd:{node.command}</span>}
        {children.length > 0 && (
          <ul style={{ margin: '4px 0 0', paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 3 }}>
            {children.map((child, idx) => renderNode(child, depth + idx + 1))}
          </ul>
        )}
      </li>
    )
  }
  return (
    <div className="kr-stack" data-testid="dsl-presentation-view">
      {pres.theme && (
        <section className="kr-section">
          <h3>{t('视觉主题配置 (Theme)', 'Visual Theme')}</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12.5, marginTop: 6 }}>
            <span className="kl-pill" data-tone="accent">preset: {pres.theme.preset || 'default'}</span>
            {pres.theme.accent && <span className="kl-pill">accent: {pres.theme.accent}</span>}
            {pres.theme.density && <span className="kl-pill">density: {pres.theme.density}</span>}
            {pres.theme.radius && <span className="kl-pill">radius: {pres.theme.radius}</span>}
          </div>
        </section>
      )}
      {stability && (
        <section className="kr-section" data-testid="presentation-stability-receipt" data-verdict={stability.verdict}>
          <h3><ShieldCheck size={15} aria-hidden="true" /> {t('冻结范围与稳定性回执', 'Frozen-Scope Stability Receipt')}</h3>
          <div className="kr-stability-row">
            <span className="kr-stability-badge" data-verdict={stability.verdict}>{stability.label}</span>
            {stability.frozenText && <span>{stability.frozenText}</span>}
            {stability.styleText && <span>{stability.styleText}</span>}
          </div>
        </section>
      )}

      <section className="kr-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <h3>{t(`样式记忆 (overrides[] · ${overrides.length})`, `Style Memory (overrides[] · ${overrides.length})`)}</h3>
          {overrides.length > 0 && (
            <button
              type="button"
              className="kr-link"
              disabled={!!removing}
              onClick={() => removeOverride(null, true)}
            >
              <Trash size={13} aria-hidden="true" />{t('清空全部样式记忆', 'Clear all overrides')}
            </button>
          )}
        </div>
        {overrides.length === 0 ? (
          <p className="kr-note">{t('当前没有局部样式覆盖。在原型中点选元素并修改颜色/字号后，样式记忆会自动记录在这里。', 'No style overrides yet. Pick an element in the prototype and restyle it to record overrides here.')}</p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {overrides.map((ov, i) => (
              <li key={`${ov.target}-${i}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 10px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#fff' }}>
                <div style={{ fontSize: 12.5 }}>
                  <code>{ov.target}</code>
                  <div style={{ color: '#475569', marginTop: 3 }}>
                    <code>{JSON.stringify(ov.props || ov.style || ov.patch || ov)}</code>
                  </div>
                </div>
                <button
                  type="button"
                  className="kr-link"
                  disabled={!!removing}
                  onClick={() => removeOverride(ov.target, false)}
                >
                  <Trash size={13} aria-hidden="true" />{t('移除', 'Remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="kr-section">
        <h3>{t(`界面结构树 (Presentation P · ${views.length} 个视图)`, `Presentation (P) Tree (${views.length} view(s))`)}</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
          {views.map((v) => (
            <details key={v.id} open style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px', background: '#fff' }}>
              <summary style={{ fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
                {v.title || v.id} <code style={{ fontWeight: 400, marginLeft: 6 }}>{v.id}</code>
                {Array.isArray(v.roles) && v.roles.length > 0 && (
                  <span style={{ fontWeight: 400, fontSize: 11.5, color: '#64748b', marginLeft: 8 }}>
                    [{v.roles.join(', ')}]
                  </span>
                )}
              </summary>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 5 }}>
                {v.root ? renderNode(v.root, 0) : (v.sections || []).map((sec) => (
                  <li key={sec.id}>
                    <strong>{sec.title || sec.id}</strong>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      </section>
    </div>
  )
}

function Value({ children }) { return <code className="kr-value">{children}</code> }

function Node({ icon: Icon, title, children, tone, onClick }) {
  const content = <><Icon aria-hidden="true" /><span><strong>{title}</strong>{children}</span></>
  return onClick
    ? <button type="button" className="kr-node" data-tone={tone} onClick={onClick}>{content}</button>
    : <div className="kr-node" data-tone={tone}>{content}</div>
}

function Flow({ lead, gate, pass, other, label: name }) {
  return (
    <div className="kr-flow" data-fork={!!other} role="group" aria-label={name}>
      <div className="kr-lead">{lead}</div>
      <span className="kr-wire" aria-hidden="true" />
      <div className="kr-gate">{gate}</div>
      <span className="kr-fork" aria-hidden="true"><i /><i /></span>
      <div className="kr-pass">{pass}</div>
      {other && <div className="kr-other">{other}</div>}
    </div>
  )
}

function RuleFlow({ context, entry, open, source }) {
  const { t, revision } = context
  const { spec } = revision
  const rule = entry.value
  const name = ruleTitle(spec, entry.kind, entry.id, t)
  const command = entry.kind === 'commands', query = entry.kind === 'queries'
  const prefix = query ? 'where' : command ? 'guard' : 'check'
  const path = `${entry.path}/${prefix}`
  const branches = command && rule.guard !== false ? commandBranches(entry) : []
  const branch = branches[0]
  const extras = ['input', 'target', prefix, 'effects', 'impl', 'modifies', 'ensures', 'entity', 'fields', 'order', 'limit']
    .filter((key) => Object.hasOwn(rule, key))
  const linked = ruleEntities(entry).map((id) => pick(spec.contract, 'entities', id)).filter(Boolean)
  const related = ['commands', 'queries', 'invariants'].flatMap((kind) => rulesOf(spec.contract, kind))
    .filter((item) => item.path !== entry.path && ruleEntities(item).some((id) => linked.some((entity) => entity.id === id)))
  const refusal = <Node icon={XCircle} tone={query ? 'muted' : 'warning'} title={query
    ? t('排除这条记录', 'Exclude the row') : t('拒绝执行', 'Reject operation')}>
    {!query && <Value>{command ? 'GUARD' : 'INVARIANT'}</Value>}
  </Node>
  return (
    <div className="kr-stack">
      {branch ? (
        <Flow label={t('写入条件分支', 'Conditional write')}
          lead={<Node icon={FileCode} title={name} tone="accent"><Value>{entry.id}</Value></Node>}
          gate={<Node icon={GitBranch} title={t('写入条件', 'Write condition')} tone="accent" onClick={() => source(entry, branch.path + '/1')}>
            <Value>{expressionText(branch.condition, t)}</Value>
          </Node>}
          pass={<BranchResult {...{ spec, branch, entry, source, t }} yes={branch.condition !== false} />}
          other={typeof branch.condition !== 'boolean' && <BranchResult {...{ spec, branch, entry, source, t }} />} />
      ) : (
        <Flow label={t('规则执行条件', 'Rule execution conditions')}
          lead={<Node icon={query ? Database : FileCode} title={name} tone="accent"><Value>{entry.id}</Value></Node>}
          gate={<Node icon={GitBranch} title={query ? t('记录筛选', 'Row filter') : command ? t('执行前提', 'Precondition') : t('整体判断', 'Global condition')}
            tone="accent" onClick={() => source(entry, path)}><Value>{expressionText(rule[prefix], t)}</Value></Node>}
          pass={rule[prefix] === false ? refusal : <Node icon={CheckCircle} tone="good" title={query ? t('进入查询结果', 'Eligible for results') : command
            ? (rule.impl ? t('调用扩展', 'Call extension') : t('尝试写入', 'Attempt writes')) : t('满足约束', 'Constraint satisfied')}>
            {rule.impl && <Value>{rule.impl.extern}()</Value>}
          </Node>}
          other={typeof rule[prefix] !== 'boolean' && refusal} />
      )}
      {!!related.length && <details className="kr-details">
        <summary>{t('同对象的规则', 'Rules for the same entities')}</summary>
        <div className="kr-chips">{related.map((item) => <button type="button" key={item.path} onClick={() => open(item)}>
          {ruleTitle(spec, item.kind, item.id, t)} <small>{groupTitle(item.kind, t)}</small>
        </button>)}</div>
      </details>}
      <div className="kr-flow-caption">
        <strong>{t('规则推演', 'Rule walkthrough')}</strong>
        <span>{command ? t('角色、目标与前置条件先检验，写入后核对断言和整体约束。', 'Role, target and guard are checked first, then postconditions and invariants after the write.')
          : query ? t('角色、筛选、返回字段和扩展共同限定读取结果。', 'Roles, filters, projected fields and extensions constrain reads.')
          : t('写入后的内核状态必须满足此约束。', 'The kernel state must satisfy this invariant after a write.')}</span>
      </div>
      {(list(rule.roles).length > 0 || linked.length > 0) && (
        <div className="kr-chips">
          {list(rule.roles).map((id) => <button type="button" key={id} onClick={() => open(pick(spec.contract, 'roles', id))}>
            <LockKey aria-hidden="true" />{ruleTitle(spec, 'roles', id, t)}</button>)}
          {linked.map((item) => <button type="button" key={item.id} onClick={() => open(item)}>
            <Database aria-hidden="true" />{ruleTitle(spec, 'entities', item.id, t)}</button>)}
        </div>
      )}
      <details className="kr-details">
        <summary>{t('执行细节与源码位置', 'Execution details and source paths')}</summary>
        <dl className="kr-properties">
          {extras.map((key) => <div key={key}>
            <dt><button type="button" className="kr-link" onClick={() => source(entry, `${entry.path}/${key}`)}><code>{key}</code></button></dt>
            <dd><Value>{key === prefix ? expressionText(rule[key], t) : showValue(rule[key], t)}</Value></dd>
          </div>)}
        </dl>
        {rule.target && <p className="kr-note">{t('按输入定位记录，并通过同一对象的授权查询核对目标可见性。', 'The input identifies the target, which must be visible through an authorized query for that entity.')}</p>}
        {rule.impl && <p className="kr-note">{t('扩展内部逻辑见实际源文件。', 'See the source file for the extension implementation.')}</p>}
      </details>
      <RuleLinks context={context} entry={entry} />
    </div>
  )
}

function BranchResult({ spec, branch, entry, source, t, yes = false }) {
  const value = yes ? branch.yes : branch.no
  const field = fieldTitle(spec, branch.entity, branch.field, t)
  const caption = typeof value === 'string'
    ? term(spec.labels, 'values', `${branch.entity}.${branch.field}.${value}`, t(true, false), label(value, t(true, false))) : null
  const condition = yes ? t('条件成立', 'Condition true') : t('否则', 'Otherwise')
  const named = caption && !caption.includes('.')
  return <Node icon={yes ? CheckCircle : GitBranch} tone={yes ? 'good' : 'warning'}
    title={named ? caption : condition} onClick={() => source(entry, branch.path + (yes ? '/2' : '/3'))}>
    {named && <small>{condition}</small>}<Value>{field} = {expressionText(value, t)}</Value>
  </Node>
}

function RuleLinks({ context, entry }) {
  const { t, revision, projectId, stamp, navigate, kernel, ready, onTraceDecision } = context
  const [expanded, setExpanded] = useState(false)
  const rule = entry.value
  const quotes = list(revision.spec.contract.sources).filter((item) => list(rule.sources).includes(item.id))
  const page = useRuleSource(projectId, revision, stamp, pageFile, ready && expanded && ['commands', 'queries'].includes(entry.kind))
  const binding = page.status === 'ready' ? pageBinding(page.value.text, entry) : null
  const live = revision.state === 'preview' || (revision.active && !kernel?.preview)
  const manifest = useRuleSource(projectId, revision, stamp, null, ready && expanded && !!rule.impl)
  const external = rule.impl && `extern/${rule.impl.extern}.mjs`
  return (
    <details className="kr-details" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{t('依据与页面绑定', 'Sources and page bindings')}</summary>
      {quotes.map((item) => <blockquote className="kr-quote" key={item.id}><code>{item.id}</code><p>{item.text}</p></blockquote>)}
      {!quotes.length && <p className="kr-note">{t('未记录此处的业务出处。', 'No business citation was recorded here.')}</p>}
      <div className="kr-actions">
        {onTraceDecision && (
          <button type="button" className="kr-link" data-testid={`trace-rule-${entry.kind}-${entry.id}`}
            onClick={() => onTraceDecision({
              id: `${entry.kind}.${entry.id}`,
              kind: 'rule',
              group: entry.kind,
              label: ruleTitle(revision.spec, entry.kind, entry.id, t),
              requestId: revision.requestId ?? null,
              ruleRefs: [`${entry.kind}.${entry.id}`],
              ...(!quotes.length && !revision.requestId && { attribution: 'unknown' }),
            })}>
            <LinkSimple aria-hidden="true" />{t('追踪此规则到交付', 'Trace rule to delivery')}
          </button>
        )}
        {revision.requestId && <button type="button" className="kr-link" onClick={() => navigate('understanding', ruleFocus(revision, entry))}>
          <LinkSimple aria-hidden="true" />{t('查看这一轮理解', 'Open this request in Understanding')}
        </button>}
        {revision.requestId && <button type="button" className="kr-link" onClick={() => navigate('knowledge', ruleFocus(revision, entry))}>
          <LinkSimple aria-hidden="true" />{t('查看本轮知识依据', 'Open knowledge for this request')}
        </button>}
        {binding && <button type="button" className="kr-link" onClick={() => navigate('delivery', ruleFocus(revision, entry, entry.path, pageFile))}>
          <FileCode aria-hidden="true" />{pageFile}
        </button>}
        {typeof binding === 'string' && live && <button type="button" className="kr-link" onClick={() => navigate('prototype', ruleFocus(revision, entry))}>
          <ArrowRight aria-hidden="true" />{t('在原型定位', 'Locate in prototype')}
        </button>}
        {external && manifest.value?.files.some((file) => file.path === external) && (
          <button type="button" className="kr-link" onClick={() => navigate('delivery', ruleFocus(revision, entry, entry.path, external))}>
            <FileCode aria-hidden="true" />{external}
          </button>
        )}
      </div>
      {expanded && ['commands', 'queries'].includes(entry.kind) && (binding ? typeof binding === 'string' ? <Value>{binding}</Value>
        : <div className="kr-note">
          <p>{t('P 声明的页面节点（仅表示绑定声明，不代表已点击或独立行为验证）。', 'Page nodes declared in P (a binding declaration, not a click or independent behavior verification).')}</p>
          {binding.nodes.map((node) => <p key={node.path}>
            <strong>{node.viewTitle || node.viewId}</strong> · <Value>{node.id}</Value> · <Value>{node.type}</Value>
            {' · '}<Value>{`${node.property}="${node.value}"`}</Value><br /><Value>{node.path}</Value>
          </p>)}
        </div>
        : <p className="kr-note" role="status">{page.status === 'loading' ? t('正在核对页面绑定…', 'Looking up page bindings…')
          : page.status === 'ready' ? t('源码中未找到这条规则的页面标记。', 'This rule has no matching markup marker in the page source.')
          : t('该版页面源码不可用，无法核对绑定。', 'Page source is unavailable for this version.')}</p>)}
    </details>
  )
}

function DataView({ context, entry, open, source }) {
  const { t, revision } = context
  const { spec } = revision
  const entities = rulesOf(spec.contract, 'entities')
  const matches = entry && entry.kind !== 'roles' && ruleEntities(entry)
  const entity = entry?.kind === 'entities' ? entry : entities.find((item) => matches && matches.includes(item.id)) ?? entities[0]
  if (!entity) return <p className="kr-empty">{t('没有已声明的数据对象。', 'No entities are declared.')}</p>
  const relations = dataRelations(spec.contract).filter(({ from, target }) => from === entity.id || target === entity.id)
  const related = ['commands', 'queries', 'invariants'].flatMap((kind) => rulesOf(spec.contract, kind))
    .filter((rule) => ruleEntities(rule).includes(entity.id))
  return <div className="kr-stack">
    <div className="kr-tools">
      <select aria-label={t('查看的数据对象', 'Entity to inspect')} value={entity.id}
        onChange={(event) => open(entities.find((item) => item.id === event.target.value))}>
        {entities.map(({ id }) => <option key={id} value={id}>{ruleTitle(spec, 'entities', id, t)}</option>)}
      </select>
      <button type="button" className="kr-link" onClick={() => source(entity, entity.path)}><Code aria-hidden="true" />{t('定位源码', 'Locate in source')}</button>
    </div>
    <div className="kr-card">
      <div className="kr-card-title"><Database aria-hidden="true" /><h3>{ruleTitle(spec, 'entities', entity.id, t)}</h3><code>{entity.id}</code></div>
      <ul className="kr-fields">
        {entity.value.fields.map((field, index) => <li key={field.id}>
          <button type="button" className="kr-link" onClick={() => source(entity, `${entity.path}/fields/${index}`)}>
            {fieldTitle(spec, entity.id, field.id, t)}
          </button>
          <div><Value>{field.type}</Value>{field.required && <small>{t('必填', 'Required')}</small>}
            {Object.hasOwn(field, 'default') && <small>{t('默认', 'Default')} {showValue(field.default, t)}</small>}
            {field.values && <small>{field.values.map((value) => showValue(value, t)).join(' / ')}</small>}</div>
        </li>)}
      </ul>
    </div>
    <div className="kr-stack kr-relations" aria-label={t('记录引用', 'Record references')}>
      {relations.map(({ from, target, field, path }) => <div className="kr-relation" key={path}>
        <button type="button" className="kr-link" onClick={() => source(pick(spec.contract, 'entities', from), path)}>
          <Value>{from}.{field}</Value>
        </button>
        <ArrowRight aria-hidden="true" />
        <button type="button" className="kr-link" onClick={() => open(pick(spec.contract, 'entities', target))}>
          <Database aria-hidden="true" />{ruleTitle(spec, 'entities', target, t)} <Value>{target}</Value>
        </button>
      </div>)}
      {!relations.length && <p className="kr-note">{t('此对象没有已声明的记录引用。', 'This entity has no declared record references.')}</p>}
    </div>
    {!!related.length && <div className="kr-card kr-related">
      <h3>{t('关联规则', 'Related rules')}</h3>
      {related.map((item) => <button type="button" className="kr-link" key={item.path} onClick={() => open(item)}>
        <CaretRight aria-hidden="true" />{ruleTitle(spec, item.kind, item.id, t)} <Value>{item.id}</Value>
      </button>)}
    </div>}
  </div>
}

function PermissionView({ context, entry, open }) {
  const { t, revision } = context
  const { spec } = revision
  const roles = rulesOf(spec.contract, 'roles')
  const items = ['commands', 'queries'].flatMap((kind) => rulesOf(spec.contract, kind))
  return <div className="kr-stack">
    <p className="kr-note">{t('矩阵显示契约授予的角色资格。当前账号及单条记录的实际可用性由原型按身份和规则核对。', 'The matrix shows role eligibility declared by the contract. The prototype determines availability for the current account and record.')}</p>
    <div className="kr-table-scroll" tabIndex={0} role="region" aria-label={t('角色与操作资格', 'Role and operation eligibility')}>
      <table className="kr-matrix">
        <thead><tr><th scope="col">{t('操作', 'Operation')}</th>
          {roles.map((role) => <th scope="col" key={role.id} data-selected={entry?.kind === 'roles' && entry.id === role.id || undefined}>
            <button type="button" className="kr-link" onClick={() => open(role)}>{ruleTitle(spec, 'roles', role.id, t)}</button>
          </th>)}
        </tr></thead>
        <tbody>{items.map((item) => <tr key={item.path} data-selected={entry?.path === item.path || undefined}>
          <th scope="row"><button type="button" className="kr-link" onClick={() => open(item)}>
            {ruleTitle(spec, item.kind, item.id, t)} <small>{groupTitle(item.kind, t)}</small>
          </button></th>
          {roles.map((role) => <td key={role.id} data-selected={entry?.kind === 'roles' && entry.id === role.id || undefined}>
            {item.value.roles.includes(role.id)
              ? <span className="kr-eligible"><CheckCircle aria-hidden="true" />{t('有资格', 'Eligible')}</span>
              : <span className="kr-ineligible">{t('未授予', 'Not granted')}</span>}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {!items.length && <p className="kr-empty">{t('没有声明命令或查询。', 'No commands or queries are declared.')}</p>}
  </div>
}

function ContractSource({ context, entry }) {
  const { t, revision, projectId, stamp, ready, navigate } = context
  const loaded = useRuleSource(projectId, revision, stamp, contractFile, ready)
  const [full, setFull] = useState(false)
  const fromFile = loaded.status === 'ready'
  const text = fromFile ? loaded.value.text : JSON.stringify(revision.spec.contract, null, 2)
  const target = entry?.sourcePath ?? entry?.path
  let matches = !!target
  if (fromFile && entry) {
    try {
      const sourceRule = atPath(JSON.parse(text), entry.path)
      matches = entry.kind === 'roles' ? sourceRule === entry.id : sourceRule?.id === entry.id
    } catch { matches = false }
  }
  const range = matches ? jsonSourceRange(text, target) : null
  const lines = text.split('\n')
  const start = range && !full ? Math.max(range[0] - 3, 0) : 0
  const end = range && !full ? Math.min(Math.max(range[0] + 12, Math.min(range[1] + 2, range[0] + 42)), lines.length) : lines.length
  return <div className="kr-stack">
    <div className="kr-file-header">
      <div className="kr-title"><FileCode aria-hidden="true" /><strong>{contractFile}</strong></div>
      <div className="kr-actions">
        {range && <button type="button" className="kr-link" onClick={() => setFull(!full)}>{full ? t('只看选中片段', 'Show selected excerpt') : t('查看完整源码', 'Show full source')}</button>}
        {fromFile && <button type="button" className="kr-link" onClick={() => navigate('delivery', entry
          ? ruleFocus(revision, entry, target, contractFile) : { requestId: revision.requestId, file: contractFile })}>
          <ArrowRight aria-hidden="true" />{t('在代码与交付查看', 'Open in Code & delivery')}
        </button>}
      </div>
    </div>
    <div className="kr-source-meta" role="status">
      {range && <Value>{target}</Value>}
      {!fromFile && <span>{loaded.status === 'loading' ? t('正在读取原文件，先显示工作版契约。', 'Loading the file. Showing the working contract.')
        : t('文件不可用，显示工作版中保存的契约。', 'File unavailable. Showing the saved working contract.')}</span>}
      {fromFile && entry && !range && <span>{t('在文件中未找到此契约路径。', 'This contract path is missing from the source file.')}</span>}
    </div>
    <pre className="kr-source" tabIndex={0} aria-label={t('契约源文本', 'Contract source text')}>
      {lines.slice(start, end).map((line, index) => {
        const number = start + index + 1
        const selected = range && number >= range[0] && number <= range[1]
        return <span className="kr-code-line" data-selected={selected || undefined} key={number}>
          <span className="kr-line-number" aria-hidden="true">{number}</span><code>{line || ' '}</code>{'\n'}
        </span>
      })}
    </pre>
  </div>
}

function statusText(status, t) {
  const names = {
    added: ['新增', 'Added'], removed: ['移除', 'Removed'], changed: ['已变动', 'Changed'],
    unchanged: ['保持', 'Unchanged'], passed: ['通过', 'Passed'], different: ['拒绝原因有差异', 'Denial reason differs'],
    failed: ['未通过', 'Failed'], unmeasured: ['未测', 'Unmeasured'],
  }
  return names[status] ? t(...names[status]) : status
}

function ChangesWorkspace({ context, revisions }) {
  const { t, revision, turn, focus, navigate, projectId, stamp, ready } = context
  const before = comparisonBase(revision, revisions)
  const next = revision.spec
  const pageOnly = revision.state === 'appearance' || next?.presentationOnly === true
  const comparison = compareRules(before?.spec, next)
  const selected = comparison.changed.find(({ kind, id }) => focus.kind === kind && focus.id === id)
  const emphasized = selected ?? comparison.changed[0]
  const highlight = emphasized?.fields.find(({ before, after }) =>
    ['string', 'number', 'boolean'].includes(typeof before) && ['string', 'number', 'boolean'].includes(typeof after))
  const check = checkEvidence(revision, turn)
  const sources = useRuleSource(projectId, revision, stamp, null, ready)
  const openRule = (version, item, suffix = '') => navigate('dsl', ruleFocus(version, item, item.path + suffix, contractFile))
  const origin = turn?.text && <blockquote className="kr-quote"><p>{turn.text}</p></blockquote>
  return <div className="kr-stack">
    <div className="kr-comparison-heading">
      <div className="kr-version">
        <small>{t('基版', 'Base')}</small>
        <strong>{before ? revisionTitle(before, t) : t('无可对照快照', 'No comparison snapshot')}</strong>
        {highlight && <Value>{showValue(highlight.before, t)}</Value>}
      </div>
      <ArrowRight aria-hidden="true" />
      <div className="kr-version" data-next>
        <small>{pageOnly ? t('同一业务版 · 页面', 'Same business version · Page')
          : revision.state === 'preview' ? t('候选 · 待采用', 'Candidate · Pending adoption') : t('所看版本', 'Selected version')}</small>
        <strong>{revisionTitle(revision, t)}</strong>
        {highlight && <Value>{showValue(highlight.after, t)}</Value>}
      </div>
    </div>
    {highlight && <button type="button" className="kr-link kr-highlight" onClick={() => openRule(revision, emphasized.current, highlight.suffix)}>
      <Code aria-hidden="true" />{ruleTitle(next, emphasized.kind, emphasized.id, t)} <code>{emphasized.current.path + highlight.suffix}</code>
    </button>}
    {revision.state === 'preview' && next.stepCount > 1 && <p className="kr-note">
      {t(`合并 ${next.stepCount} 次修改，按已采用基版核对累计影响。`, `${next.stepCount} edits compared with the adopted base.`)}
    </p>}
    {turn?.requestId && <details className="kr-details" open={revision.state === 'blocked' || undefined}>
      <summary>{t('本轮原话', 'Request')}</summary>
      {origin || <p className="kr-note">{t('本轮没有独立原话记录。', 'No separate request text was recorded.')}</p>}
      <button type="button" className="kr-link" onClick={() => navigate('understanding', { ...focus, requestId: turn.requestId, file: undefined })}>
        <LinkSimple aria-hidden="true" />{t('回到这一轮', 'Open this request in Understanding')}
      </button>
    </details>}
    {before && next ? <>
      <section className="kr-card kr-rule-diffs" aria-label={t('契约变化', 'Contract changes')}>
        <div className="kr-card-title"><GitDiff aria-hidden="true" /><h3>{t('契约变化', 'Contract changes')}</h3></div>
        {!comparison.changed.length && <p className="kr-note">{t('前后快照的业务规则保持一致。', 'Business rules are unchanged between these snapshots.')}</p>}
        {comparison.changed.map((change) => <RuleDifference key={`${change.kind}.${change.id}`}
          {...{ change, before, revision, t, navigate, openRule }} selected={change === selected} />)}
        {!!comparison.unchanged.length && <details className="kr-details kr-inset">
          <summary>{t(`规则内容保持 · ${comparison.unchanged.length}`, `Rule definitions unchanged · ${comparison.unchanged.length}`)}</summary>
          <p className="kr-note">{t('来自契约对照，实际行为见下方记录。', 'From the contract comparison. Recorded behavior is shown below.')}</p>
          <div className="kr-chips">
            {comparison.unchanged.map((item) => <button type="button" key={`${item.kind}.${item.id}`} onClick={() => openRule(revision, item)}>
              {ruleTitle(next, item.kind, item.id, t)}
            </button>)}
          </div>
        </details>}
      </section>
      <FileDifferences context={context} before={before} next={sources} />
    </> : <p className="kr-note">{revision.state === 'blocked' ? t('本轮要求未落实，未生成可对照的工作版。', 'This request remains unimplemented and has no comparable working version.')
      : t('缺少前后两份契约，无法逐条比较。', 'Two contract snapshots are required for a rule comparison.')}</p>}
    {revision.state === 'preview' && <TrialImpact context={context} />}
    <CheckPanel context={context} check={check} sources={sources} />
  </div>
}

function RuleDifference({ change, before, revision, t, selected, navigate, openRule }) {
  const { old, current, kind, id, status, fields } = change
  const name = ruleTitle((current ? revision : before).spec, kind, id, t)
  const spec = current ? revision : before
  const entry = current ?? old
  return <details className="kr-diff" open={selected || undefined}>
    <summary><span><strong>{name}</strong><small>{groupTitle(kind, t)} · {id}</small></span>
      <span className="kr-status" data-state={status}>{statusText(status, t)}</span></summary>
    <div className="kr-diff-body">
      {fields.map((part) => <div className="kr-diff-part" key={part.suffix}>
        <button type="button" className="kr-link" onClick={() => openRule(spec, entry, part.suffix)}>
          <Code aria-hidden="true" /><code>{entry.path + part.suffix}</code>
        </button>
        <div className="kr-values">
          <div><small>{t('改前', 'Before')}</small><Value>{showValue(part.before, t)}</Value></div>
          <div><small>{t('改后', 'After')}</small><Value>{showValue(part.after, t)}</Value></div>
        </div>
      </div>)}
      {kind === 'extern' && <button type="button" className="kr-link" onClick={() => navigate('delivery', {
        requestId: (status === 'removed' ? before : revision).requestId, kind: undefined, id: undefined,
        path: undefined, file: `extern/${id}.mjs`,
      })}><FileCode aria-hidden="true" />{`extern/${id}.mjs`}</button>}
    </div>
  </details>
}

function FileDifferences({ context, before, next }) {
  const { t, revision, projectId, stamp, ready, navigate, focus } = context
  const [expanded, setExpanded] = useState(false)
  const old = useRuleSource(projectId, before, stamp, null, expanded && ready)
  const files = compareFiles(old.value?.files, next.value?.files)
  const waiting = old.status === 'loading' || next.status === 'loading'
  return <details className="kr-details" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{t('页面与源文件差异', 'Page and source file changes')}</summary>
    {expanded && !files && <p className="kr-note" role="status">{waiting ? t('正在读取前后文件清单…', 'Loading file lists for both versions…')
      : t('至少一侧没有可读取的文件清单，文件差异未核对。', 'A file list is unavailable. File changes could not be verified.')}</p>}
    {files?.length === 0 && <p className="kr-note">{t('两个快照没有已登记的源文件。', 'Neither snapshot has registered source files.')}</p>}
    {!!files?.length && <ul className="kr-files">{files.map((file) => <li key={file.path}>
      <code>{file.path}</code>
      <span className="kr-status" data-state={file.status}>{statusText(file.status, t)}</span>
      {[['old', before, t('改前', 'Before')], ['current', revision, t('改后', 'After')]].map(([key, version, title]) => file[key] && (
        <button type="button" className="kr-link" key={key} aria-label={`${title} ${file.path}`} onClick={() => navigate('delivery', {
          requestId: version.requestId, kind: focus.kind, id: focus.id, path: undefined, file: file.path,
        })}>{title}<ArrowRight aria-hidden="true" /></button>
      ))}
    </li>)}</ul>}
  </details>
}

function TrialImpact({ context }) {
  const { t, revision, kernel } = context
  const spec = revision.spec
  const visibility = list(spec.visibility), actions = list(spec.actionImpact)
  const alias = (actor) => {
    const index = list(kernel?.actors).findIndex((item) => item.id === actor)
    if (index < 0) return t('试用身份', 'Trial identity')
    const roles = kernel.actors[index].roles.map((role) => ruleTitle(spec, 'roles', role, t)).join(' / ')
    return t(`身份 ${index + 1}`, `Identity ${index + 1}`) + (roles ? ` · ${roles}` : '')
  }
  const count = (value) => Array.isArray(value) ? value.length : Number.isSafeInteger(value) ? value : '—'
  return <details className="kr-details">
    <summary>{t('试用副本影响', 'Trial snapshot impact')}</summary>
    {spec.layoutChanged && <p className="kr-note">{Number.isSafeInteger(spec.preservedRows)
      ? t(`迁移保留 ${spec.preservedRows} 条记录。`, `Migration retained ${spec.preservedRows} records.`)
      : Number.isSafeInteger(spec.clearedRows) ? t(`采用会清空 ${spec.clearedRows} 条试用记录。`, `Adoption would clear ${spec.clearedRows} trial records.`)
      : t('记录迁移结果未记录。', 'No migration result was recorded.')}</p>}
    {!!visibility.length && <div className="kr-observations">
      <h3>{t('可见记录数变化', 'Changes in visible records')}</h3>
      <ul>{visibility.map((row) => <li key={JSON.stringify([row.actor, row.entity])}>
        <span>{alias(row.actor)} · {ruleTitle(spec, 'entities', row.entity, t)}</span>
        {row.unmeasured ? <strong>{statusText('unmeasured', t)}</strong> : <Value>+{count(row.added)} / −{count(row.removed)}</Value>}
      </li>)}</ul>
    </div>}
    {!!actions.length && <div className="kr-observations">
      <h3>{t('目标操作资格变化', 'Changes in target eligibility')}</h3>
      <ul>{actions.map((row) => <li key={JSON.stringify([row.actor, row.entity, row.command])}>
        <span>{alias(row.actor)} · {ruleTitle(spec, 'commands', row.command, t)}</span>
        <span><Value>+{count(row.added)} / −{count(row.removed)}</Value>{row.inputChange && <small>
          {t('需补输入', 'Needs input')} {count(row.inputChange.required)} · {t('已齐备', 'Ready')} {count(row.inputChange.ready)}
        </small>}</span>
      </li>)}</ul>
    </div>}
    {!visibility.length && !actions.length && <p className="kr-note">{t('未记录逐身份的记录或操作差异。', 'No per-identity record or action differences were recorded.')}</p>}
  </details>
}

function CheckPanel({ context, check, sources }) {
  const { t, revision, turn, kernel, focus } = context
  const conditions = revision.spec?.verification ?? (!check.pageOnly ? turn?.result?.verification : undefined)
  const disagreements = list(conditions?.disagreements)
  const unimplemented = list(turn?.result?.unimplemented?.quotes)
  const currentFailure = !focus.requestId && kernel?.viewError
  const page = pageObservation(sources.value)
  const sizes = list(page?.sizes)
  const outcome = (value) => Array.isArray(value?.rows) ? t(`${value.rows.length} 行`, `${value.rows.length} rows`)
    : value?.code || value?.status || t('无记录', 'Unrecorded')
  const discrepancy = (item) => item.kind === 'order' ? t('顺序有差异', 'Order differs')
    : Array.isArray(item.expected?.rows) && item.expected.rows.length > 0 && item.expected.rows.length === item.actual?.rows?.length
      ? t('行数相同，仍有差异', 'Same row count, with differences') : ''
  return <section className="kr-card kr-checks" aria-label={t('验证记录', 'Verification records')}>
    <div className="kr-card-title"><ShieldCheck aria-hidden="true" /><h3>{t('验证记录', 'Verification records')}</h3></div>
    <div className="kr-check-row">
      <span>{t('业务 · 自动检查记录', 'Business · Automated checks')}
        {check.pageOnly && conditions && <small>{t('沿用同一业务版记录', 'Recorded against the same business version')}</small>}
      </span>
      <span className="kr-status" data-state={check.status}>{statusText(check.status, t)} {check.count}</span>
    </div>
    <div className="kr-check-row">
      <span>{t('该页 · 检查记录', 'Page · Inspection record')}</span>
      <span className="kr-status">{page ? t('已记录', 'Recorded') : sources.status === 'loading'
        ? t('正在读取', 'Loading') : t('未记录', 'Unrecorded')}</span>
    </div>
    {page && (sizes.length > 0 || list(page.limitations).length > 0) && <details className="kr-details kr-inset">
      <summary>{t('同版页面观测', 'Observations for this page')}</summary>
      <ul className="kr-check-log">
        {sizes.map(({ width, height, issues }, index) => <li key={index}><code>{width}×{height}</code>
          <span>{!Array.isArray(issues) ? t('问题明细未记录', 'Issue details unavailable')
            : issues.length ? issues.map((item) => findingText(item, t)).join(' · ') : t('未报告问题', 'No issues reported')}</span>
        </li>)}
        {list(page.limitations).map((line, index) => <li key={`limit-${index}`}>{measurementText(line, t)}</li>)}
      </ul>
    </details>}
    {currentFailure && <p className="kr-note" data-tone="warning">
      <strong>{t('当前请求', 'Current request')} · </strong>{viewFailure(currentFailure, t)}
    </p>}
    {!!check.failures.length && <ul className="kr-check-log">{check.failures.map((code, index) => <li key={`${code}-${index}`}>
      <XCircle aria-hidden="true" />{issue(code, t)} <code>{code}</code>
    </li>)}</ul>}
    {!!unimplemented.length && <ul className="kr-check-log">{unimplemented.map((quote, index) => <li key={index}><XCircle aria-hidden="true" />{quote}</li>)}</ul>}
    {!!disagreements.length && <details className="kr-details kr-inset">
      <summary>{t('预期与实际不符', 'Expected and actual differ')} · {disagreements.length}</summary>
      <ul className="kr-check-log">{disagreements.map((item, index) => <li key={index}>
        <XCircle aria-hidden="true" /><span><code>{item.command ?? item.query ?? item.id ?? '—'}</code>
          {' '}{t('预期', 'Expected')} {outcome(item.expected)} · {t('实际', 'Actual')} {outcome(item.actual)}
          {discrepancy(item) && <small> · {discrepancy(item)}</small>}</span>
      </li>)}</ul>
    </details>}
    {revision.state === 'preview' && <p className="kr-note kr-with-icon"><ClockCounterClockwise aria-hidden="true" />
      {t('采用前可继续在原型核对业务结果。', 'Continue checking business outcomes in the prototype before adoption.')}
    </p>}
  </section>
}
