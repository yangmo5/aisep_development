import React, { useId, useLayoutEffect, useRef, useState } from 'react'
import { api, base } from './kernel-client.mjs'
import { observationScope, observationTarget, observeRecord, sameObservationTarget } from './kernel-observations.mjs'
import { fetchPerspective } from './kernel-perspective.mjs'
import { KernelPerspectiveMatrix } from './KernelPerspectiveMatrix.jsx'
import { trialPeople } from './trial-people.mjs'
import './kernel-observations.css'

const statusLabels = {
  readable: ['已读回', 'Read back'],
  'not-returned': ['未读回', 'No readback'],
  refused: ['查询拒绝', 'Read refused'],
  unmeasured: ['未测', 'Unmeasured'],
}

const reasons = {
  filter: ['筛选范围未证实', 'Filter scope unverified'],
  coverage: ['缺少可核对的读取路径', 'No verifiable read path'],
  unavailable: ['这次读取未完成', 'Read incomplete'],
  'no-record': ['这次没有证实该记录仍可读', 'Record readback unconfirmed'],
}

function Result({ observation, t }) {
  const kind = observation?.kind ?? 'unmeasured'
  const why = observation && reasons[observation.reason]
  return <>
    <span className="ko-status" data-status={kind}>{t(...statusLabels[kind])}</span>
    {why && <small className="ko-reason">{t(...why)}</small>}
  </>
}

function CheckTime({ checkpoint, t }) {
  if (!checkpoint?.recordedAt) return null
  const time = new Date(checkpoint.recordedAt)
  if (!Number.isFinite(time.getTime())) return null
  const today = new Date()
  const sameDay = time.getFullYear() === today.getFullYear() &&
    time.getMonth() === today.getMonth() && time.getDate() === today.getDate()
  return <time dateTime={checkpoint.recordedAt} title={checkpoint.recordedAt}>{new Intl.DateTimeFormat(t('zh-CN', 'en-US'), {
    ...(!sameDay && { month: 'short', day: 'numeric' }),
    hour: 'numeric', minute: '2-digit', second: '2-digit',
  }).format(time)}</time>
}

function hasReadback(checkpoint) {
  return Object.values(checkpoint?.byActor ?? {}).some(({ kind }) => kind !== 'unmeasured')
}

function validFollowUp(baseline, latest) {
  if (!latest) return false
  const before = Date.parse(baseline?.recordedAt), after = Date.parse(latest?.recordedAt)
  return Number.isFinite(before) && Number.isFinite(after) && after >= before
}

export function TrialReadback({ readback, kernel, t }) {
  const { actor, target, baseline, latest: rawLatest, version, staleAfterWrite } = readback
  const latest = validFollowUp(baseline, rawLatest) ? rawLatest : null
  const results = trialPeople(kernel, t(true, false)).map(({ id, name }) => ({
    id, name, before: baseline.byActor[id]?.kind ?? 'unmeasured', after: latest?.byActor[id]?.kind ?? 'unmeasured',
  })).filter(({ before, after }) => before !== 'unmeasured' || after !== 'unmeasured')
  const featured = (latest && results.find(({ before, after }) =>
    before !== after && before !== 'unmeasured' && after !== 'unmeasured')) ??
    results.find(({ id }) => id === actor) ?? results[0]
  if (!featured) return null
  const label = ({ name, before, after }) => (
    <>{name} {t(...statusLabels[before])}{latest && before !== after && <> → {t(...statusLabels[after])}</>}</>
  )
  return <details className="ko-readback" data-stale-after-write={staleAfterWrite || undefined}>
    <summary>
      {t('本次试用', 'This trial')} · #{target.id} · {label(featured)}
      {staleAfterWrite && <span className="ko-stale-tag">{t('（核对后有新操作）', ' (trial changed after check)')}</span>}
    </summary>
    <div className="ko-readback-times">
      {Number.isSafeInteger(version) && <span>V{version}</span>}
      <span>{t('起点', 'Baseline')} <CheckTime checkpoint={baseline} t={t} /></span>
      {latest && <span>{t('再次核对', 'Follow-up')} <CheckTime checkpoint={latest} t={t} /></span>}
    </div>
    {staleAfterWrite && <p className="ko-stale-note">
      {t('此次核对后原型发生过写入操作，旧读回不能证明当前状态仍成立，请回到原型再次核对。',
        'Trial data changed after this check. Earlier readbacks do not prove current state; check again in the prototype.')}
    </p>}
    {results.length > 1 && <ul>
      {results.filter(({ id }) => id !== featured.id).map(result => <li key={result.id}>{label(result)}</li>)}
    </ul>}
  </details>
}

export function KernelObservations(props) {
  const scope = observationScope(props.projectId, props.kernel)
  return scope ? <ObservationPanel key={scope} {...props} scope={scope} /> : null
}

function ObservationPanel({
  projectId, kernel, actor, reference, referenceStale, writeEpoch = 0, lastWriteAt = null,
  t, onPick, onReadback, onNavigateRule, scope, active = true,
}) {
  const title = t('同一记录核对', 'Same-record check')
  const heading = useId(), notes = useId()
  const [entries, setEntries] = useState(() => new Map())
  const [viewMode, setViewMode] = useState('table')
  const [operation, setOperation] = useState(null)
  const running = useRef(null)
  const selected = observationTarget(kernel, actor, reference)
  const entry = entries.get(actor)
  const comparison = sameObservationTarget(entry?.target, selected) ? entry : null
  const activePerspective = comparison?.perspectiveBaseline
    ? { baseline: comparison.perspectiveBaseline, latest: comparison.perspectiveLatest }
    : null
  const stale = operation?.status === 'stale'
  const target = stale ? null : referenceStale ? comparison?.target : selected
  const recordNumber = active && !stale && !referenceStale ? selected?.id : undefined
  const recordDescription = `${heading}-record`
  const sameOperation = operation?.actor === actor && sameObservationTarget(operation?.target, target)
  const pending = sameOperation && operation.status === 'pending'
  const people = trialPeople(kernel, t(true, false))
  const version = kernel.preview ?? kernel.current
  const latestEpoch = comparison ? (comparison.latest ? comparison.latestEpoch : comparison.baselineEpoch) : writeEpoch
  const staleAfterWrite = !!comparison && writeEpoch > latestEpoch

  // A finished check stays available across tabs. In-flight reads still stop below.
  const binding = reference?.binding
  const latestAppearance = kernel.current?.appearances?.at(-1)
  useLayoutEffect(() => {
    const matched = !stale && comparison?.binding === binding &&
      (hasReadback(comparison?.baseline) || hasReadback(comparison?.latest))
    onReadback?.(matched ? {
      ...comparison,
      scope,
      actor,
      version: version?.number,
      requestId: kernel.preview?.request ?? latestAppearance ?? kernel.current?.request,
      ...(Number.isSafeInteger(reference?.rev) && { rev: reference.rev }),
      writeEpoch,
      lastWriteAt,
      staleAfterWrite,
    } : null)
  }, [onReadback, stale, comparison, binding, scope, actor, version?.number, kernel.preview?.request, latestAppearance, kernel.current?.request, reference?.rev, writeEpoch, lastWriteAt, staleAfterWrite])

  // Cancel unfinished reads when the view, selection or its trial write changes.
  const targetKey = target ? JSON.stringify(target) : null
  const refKey = reference ? `${reference.session ?? ''}:${reference.binding ?? ''}:${reference.stale ? 1 : 0}` : null
  useLayoutEffect(() => {
    setOperation(previous => previous?.status === 'stale' ? previous : null)
    return () => {
      running.current?.abort()
      running.current = null
    }
  }, [active, actor, refKey, targetKey])

  function clear() {
    setEntries(previous => {
      const next = new Map(previous)
      next.delete(actor)
      return next
    })
    setOperation(null)
  }

  async function readBoth(controller, { includePerspective = false } = {}) {
    const epochAtCheck = writeEpoch
    const checkpoint = await observeRecord({
      kernel, target, read: referenceStale ? undefined : reference?.read, signal: controller.signal,
      query: (identity, id, input, signal) => api(base(projectId) + '/kernel', {
        method: 'POST', signal, body: { method: 'query', session: kernel.session, actor: identity, id, input },
      }),
    })
    if (controller.signal.aborted) return
    let snap = null
    if (includePerspective) {
      snap = await fetchPerspective({
        projectId, kernel, target, read: referenceStale ? undefined : reference?.read,
        signal: controller.signal, api, base, zh: t(true, false),
      })
      if (controller.signal.aborted) return
    }
    setEntries((previous) => {
      const prev = previous.get(actor)
      const matched = sameObservationTarget(prev?.target, target) ? prev : null
      const nextEntry = matched
        ? {
            ...matched,
            latest: checkpoint,
            latestEpoch: epochAtCheck,
            ...(snap && {
              perspectiveBaseline: matched.perspectiveBaseline ?? snap,
              perspectiveLatest: matched.perspectiveBaseline ? snap : null,
            }),
          }
        : {
            target,
            binding,
            baseline: checkpoint,
            baselineEpoch: epochAtCheck,
            latest: null,
            latestEpoch: null,
            perspectiveBaseline: snap,
            perspectiveLatest: null,
          }
      return new Map(previous).set(actor, nextEntry)
    })
  }

  async function openPerspectives() {
    setViewMode('cards')
    if (!active || !target || running.current) return
    // Already have perspective matching the latest check state.
    if (comparison?.perspectiveBaseline && (!comparison.latest || comparison.perspectiveLatest)) return
    const controller = new AbortController()
    running.current = controller
    const epochAtCheck = writeEpoch
    setOperation({ actor, target, status: 'pending' })
    try {
      if (!comparison) {
        await readBoth(controller, { includePerspective: true })
      } else {
        const snap = await fetchPerspective({
          projectId, kernel, target, read: referenceStale ? undefined : reference?.read,
          signal: controller.signal, api, base, zh: t(true, false),
        })
        if (controller.signal.aborted) return
        setEntries((previous) => {
          const prev = previous.get(actor)
          if (!sameObservationTarget(prev?.target, target)) return previous
          return new Map(previous).set(actor, {
            ...prev,
            perspectiveBaseline: prev.perspectiveBaseline ?? snap,
            perspectiveLatest: prev.perspectiveBaseline ? snap : prev.perspectiveLatest,
            ...(prev.latest ? { latestEpoch: epochAtCheck } : { baselineEpoch: epochAtCheck }),
          })
        })
      }
      if (!controller.signal.aborted) setOperation({ actor, target, status: 'complete' })
    } catch (error) {
      if (controller.signal.aborted) return
      if (error.code === 'STALE_BASE' || error.code === 'NO_TRIAL') {
        setEntries(new Map())
        setOperation({ status: 'stale' })
      } else setOperation({ actor, target, status: 'unavailable' })
    } finally {
      if (running.current === controller) running.current = null
    }
  }

  async function check() {
    if (!active || !target || running.current) return
    const controller = new AbortController()
    running.current = controller
    setOperation({ actor, target, status: 'pending' })
    try {
      await readBoth(controller, { includePerspective: viewMode === 'cards' || !!comparison?.perspectiveBaseline })
      if (!controller.signal.aborted) setOperation({ actor, target, status: 'complete' })
    } catch (error) {
      if (controller.signal.aborted) return
      if (error.code === 'STALE_BASE' || error.code === 'NO_TRIAL') {
        setEntries(new Map())
        setOperation({ status: 'stale' })
      } else setOperation({ actor, target, status: 'unavailable' })
    } finally {
      if (running.current === controller) running.current = null
    }
  }

  const message = pending ? t('正在按身份读取', 'Reading as each identity')
    : sameOperation && operation.status === 'unavailable' ? t('读取未完成，请重试。', 'Read incomplete. Try again.')
    : sameOperation && operation.status === 'complete' ? t('此次读取已结束。', 'This check has finished.') : ''

  return <details className="ko-panel" hidden={!active}>
    <summary className="ko-summary" aria-describedby={recordNumber === undefined ? undefined : recordDescription}>
      <span>
        <span id={heading}>{title}</span>
        {recordNumber !== undefined && <>
          <span className="ko-record" aria-hidden="true"> · #{recordNumber}</span>
          <span id={recordDescription} hidden>{t(`所选记录 #${recordNumber}`, `Selected record #${recordNumber}`)}</span>
        </>}
      </span>
      <span className="ko-version">{kernel.preview
        ? t(`预览 V${version.number} · 未采用`, `Preview V${version.number} · unadopted`)
        : t(`工作版 V${version.number}`, `Working V${version.number}`)}</span>
    </summary>
    <div className="ko-content">
      {target ? <>
        <div className="ko-tools">
          <button type="button" className="outline ko-check" disabled={pending} onClick={check}>
            {comparison ? t('再次核对', 'Check again') : t('记录对照起点', 'Record baseline')}
          </button>
          {comparison && <button type="button" className="quiet ko-clear" disabled={pending} onClick={clear}>
            {t('清除对照', 'Clear comparison')}
          </button>}
          <div className="ko-mode" role="group" aria-label={t('对照视图', 'Comparison view')}>
            <button type="button" aria-pressed={viewMode === 'table'} onClick={() => setViewMode('table')}>
              {t('表格', 'Table')}
            </button>
            <button type="button" aria-pressed={viewMode === 'cards'} disabled={pending} onClick={openPerspectives}>
              {t('视角矩阵', 'Perspectives')}
            </button>
          </div>
          <span className="ko-feedback" role="status">{message}</span>
        </div>
        <p id={notes} className="ko-note">{staleAfterWrite
          ? t('上次核对后原型已有新写入，请再次核对以确认当前状态。',
            'Trial data changed after the last check. Check again to verify the current state.')
          : comparison
            ? t('在原型操作后可再次核对。未读回只表示本次查询没有返回这条记录。',
              'After acting in the prototype, check again. No readback means these reads returned no matching record.')
            : t('以各试用身份读取所选记录。可在原型操作前后各核对一次。',
              'Reads the selected record as each trial identity. Check once before acting and again afterwards.')}</p>
        {viewMode === 'cards' && activePerspective ? (
          <KernelPerspectiveMatrix
            baseline={activePerspective.baseline}
            latest={activePerspective.latest}
            onNavigateRule={onNavigateRule}
            t={t}
          />
        ) : (
        <table className="ko-matrix" aria-labelledby={heading} aria-describedby={notes} aria-busy={pending}>
          <thead><tr>
            <th scope="col">{t('试用身份', 'Trial identity')}</th>
            <th scope="col">{t('起点', 'Baseline')}<CheckTime checkpoint={comparison?.baseline} t={t} /></th>
            <th scope="col">{t('再次核对', 'Follow-up')}<CheckTime checkpoint={comparison?.latest} t={t} /></th>
          </tr></thead>
          <tbody>{people.map(person => <tr key={person.id}>
            <th scope="row"><span>{person.name}</span>{person.role && <small>{person.role}</small>}</th>
            <td><Result observation={comparison?.baseline.byActor[person.id]} t={t} /></td>
            <td><Result observation={comparison?.latest?.byActor[person.id]} t={t} /></td>
          </tr>)}</tbody>
        </table>
        )}
      </> : <div className="ko-empty">
        {stale ? <p role="status">{t('工作区已更新，请刷新后重新选择记录。',
          'The workspace changed. Refresh and select the record again.')}</p>
          : <p>{t('选择一条当前身份已读到的记录。', 'Pick a record visible to the current trial identity.')}</p>}
        {!stale && onPick && <button type="button" className="outline ko-check" onClick={onPick}>
          {t('选择记录', 'Pick a record')}
        </button>}
      </div>}
    </div>
  </details>
}
